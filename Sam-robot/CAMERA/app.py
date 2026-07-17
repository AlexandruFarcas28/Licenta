"""
Flask server for MJPEG video streaming from the SAM robot camera.

Captures frames from the local camera (USB/CSI via OpenCV VideoCapture),
sends them to a Redis queue to be consumed by yolo_consumer.py,
and exposes an MJPEG endpoint on port 5000 for direct viewing.

Captured frames are pushed to the Redis "video" queue and consumed by
yolo_consumer.py (port 5002) for YOLO detection, independently of this server.

Environment variables (from Redis):
  REDIS_HOST     - Redis hostname (default 'localhost')
  REDIS_PASSWORD - Redis password (default '')
  REDIS_PORT     - Redis port (default 6379)

@author: Farcas Alexandru
@version: 1.0
"""

import cv2
import numpy as np
import time
import logging
from threading import Thread, Event
from flask import Flask, Response
from redis import ConnectionPool, Redis
import os
import redis

redis_config = {
    "server": os.getenv('REDIS_HOST', 'localhost'),
    "passwd": os.getenv('REDIS_PASSWORD', ''),
    "port": int(os.getenv('REDIS_PORT', 6379)),
    "db": 0
}

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = Flask(__name__)


class CamStream:
    """
    Captures frames from one or more cameras and optionally saves them to Redis.

    Supports two operating modes:
      - use_cache=False: captures directly on demand (simple, no buffering)
      - use_cache=True:  background thread that continuously pushes to the Redis queue,
                         also retaining the latest frame in memory for live streaming

    The Redis queue has size _queue_length and uses rpush + ltrim to
    keep only the most recent frames.
    """

    def __init__(self, cam_addr_list, image_size=(640, 480), fps=30, use_cache=False):
        """
        Initializes the camera capturer.

        @param cam_addr_list: list of camera addresses (int for local camera, str for RTSP/HTTP)
        @type cam_addr_list:  list[int | str]
        @param image_size:    dimensions to which frames are resized (width, height)
        @type image_size:     tuple[int, int]
        @param fps:           desired capture rate (frames per second)
        @type fps:            int
        @param use_cache:     if True, enables storing frames in Redis
        @type use_cache:      bool
        """
        self._cams = [cv2.VideoCapture(addr) for addr in cam_addr_list]
        self.fps = fps
        self._image_size = image_size
        self._use_cache = use_cache
        self.latest_frame = None
        self._cache_running = False
        if self._use_cache:
            self._redis_db = self._get_redis_conn(host=redis_config["server"],
                                                  passwd=redis_config["passwd"],
                                                  port=redis_config["port"],
                                                  db=redis_config["db"])
            self._queue_name = "video"
            self._queue_length = 1000000

    def _get_redis_conn(self, host, passwd, port, db):
        """
        Creates and returns a Redis connection via ConnectionPool.

        @param host:   Redis server hostname
        @type host:    str
        @param passwd: Redis authentication password
        @type passwd:  str
        @param port:   Redis server port
        @type port:    int
        @param db:     Redis database index
        @type db:      int
        @return: Redis instance connected via pool
        @rtype: redis.Redis
        """
        pool = ConnectionPool(host=host, password=passwd, port=port, db=db)
        redis_db = Redis(connection_pool=pool)
        return redis_db

    def start_cache(self):
        """
        Starts the frame capture and caching thread in Redis.

        @return: self (for method chaining)
        @rtype: CamStream
        """
        self._start_caching = Event()
        self._cache_running = True
        self.p = Thread(target=self._cache_image, args=(self._cams,))
        self.p.start()
        return self

    def _cache_image(self, cams):
        """
        Background thread: captures frames and continuously pushes them to Redis.

        Runs until the self._start_caching event is set (at stop_cache()).
        Also retains the latest frame in self.latest_frame for direct access.
        If use_cache=True, stores frames as numpy bytes in the Redis queue.

        @param cams: list of cv2.VideoCapture objects
        @type cams:  list[cv2.VideoCapture]
        @return: None
        @rtype: None
        """
        while not self._start_caching.is_set():
            try:
                frames = [self._capture_frame(cam) for cam in cams]
                if frames:
                    self.latest_frame = frames[0]
                    if self._use_cache:
                        frames = np.stack(frames)
                        info = frames.tobytes()
                        self._redis_db.rpush(self._queue_name, info)
                        self._redis_db.ltrim(self._queue_name, 0, self._queue_length)
                        logger.info("Frame cached successfully")
                else:
                    logger.warning("No frames captured for caching")
            except Exception as e:
                logger.error(f"Error in caching frames: {e}")
            time.sleep(1 / self.fps)

    def _capture_frame(self, cam):
        """
        Captures a single frame from a VideoCapture object and resizes it.

        If the capture fails, returns a black frame of the correct size.

        @param cam: the open camera object
        @type cam:  cv2.VideoCapture
        @return: the captured frame as a BGR numpy array (H x W x 3)
        @rtype: numpy.ndarray
        """
        ret, frame = cam.read()
        if ret:
            if self._image_size:
                frame = cv2.resize(frame, self._image_size)
            return frame
        logger.warning("Failed to capture frame from camera")
        return np.zeros((self._image_size[1], self._image_size[0], 3), dtype=np.uint8)

    def stop_cache(self):
        """
        Stops the caching thread and releases all camera objects.

        @return: self (for method chaining)
        @rtype: CamStream
        """
        self._start_caching.set()
        self.p.join(timeout=0.5)
        self._cache_running = False
        for cam in self._cams:
            cam.release()
        return self

    def capture(self):
        """
        Returns the most recent available frame.

        Priority: live frame from thread -> Redis cache -> black frame.
        In non-cache mode: captures directly and synchronously.

        @return: the current frame as a BGR numpy array (H x W x 3)
        @rtype: numpy.ndarray
        """
        if not self._cache_running:
            frames = [self._capture_frame(cam) for cam in self._cams]
            if frames:
                return frames[0]
            else:
                logger.error("Failed to capture frame from all cameras")
                return np.zeros((self._image_size[1], self._image_size[0], 3), dtype=np.uint8)

        if self.latest_frame is not None:
            return self.latest_frame
        else:
            logger.warning("No live frame available, attempting to fetch from cache")
            if self._use_cache:
                return self._fetch_from_cache()
            return np.zeros((self._image_size[1], self._image_size[0], 3), dtype=np.uint8)

    def _fetch_from_cache(self):
        """
        Extracts a frame from the Redis queue (LPOP - destructive, consumes the oldest frame).

        Reconstructs the numpy frame from the raw binary buffer. Verifies
        the buffer size alignment with the expected frame size.

        @return: the first frame from the Redis queue, or a black frame if the queue is empty/error
        @rtype: numpy.ndarray
        """
        frame_buf = self._redis_db.lpop(self._queue_name)
        if frame_buf:
            buffer_size = len(frame_buf)
            frame_size = self._image_size[0] * self._image_size[1] * 3
            frames_count = buffer_size // frame_size

            logger.info(f"Buffer size: {buffer_size}, Frame size: {frame_size}, Frames count: {frames_count}")

            if buffer_size % frame_size == 0:
                frames = np.reshape(
                    np.frombuffer(frame_buf, dtype=np.uint8),
                    (frames_count, self._image_size[1], self._image_size[0], 3)
                )
                return frames[0]
            else:
                logger.error("Buffer size does not match expected size for reshaping")
        return np.zeros((self._image_size[1], self._image_size[0], 3), dtype=np.uint8)


def generate_frames(cs):
    """
    MJPEG generator that continuously delivers JPEG frames for HTTP streaming.

    Calls cs.capture() on each iteration, encodes to JPEG and yields
    the chunk in multipart/x-mixed-replace format. Speed is limited to cs.fps.

    @param cs: active CamStream instance
    @type cs:  CamStream
    @return: bytes generator in MJPEG format
    @rtype: Generator[bytes, None, None]
    """
    while True:
        frame = cs.capture()
        ret, buffer = cv2.imencode('.jpg', frame)
        if not ret:
            logger.error("Failed to encode frame")
            continue
        frame = buffer.tobytes()
        yield (b'--frame\r\n'
               b'Content-Type: image/jpeg\r\n\r\n' + frame + b'\r\n')
        time.sleep(1 / cs.fps)


@app.route('/video_feed')
def video_feed():
    """
    Endpoint for continuous MJPEG video stream from the camera.

    @return: MJPEG stream (mimetype: multipart/x-mixed-replace; boundary=frame)
    @rtype: flask.Response
    """
    return Response(generate_frames(cs), mimetype='multipart/x-mixed-replace; boundary=frame')


def test_cam_stream():
    """
    Main initialization and startup function for the camera Flask server.

    Initializes CamStream with the local camera (index 0), starts the Redis
    caching thread and launches the Flask server on port 5000.

    @return: None
    @rtype: None
    """
    global cs
    addr = [0]
    cs = CamStream(addr, (640, 480), use_cache=True, fps=30)
    cs.start_cache()

    app.run(host='0.0.0.0', port=5000, threaded=True, use_reloader=False)


if __name__ == "__main__":
    test_cam_stream()
