"""
YOLO object detection service with decoupled MJPEG streaming (refactored module).

Runs INDEPENDENTLY and IN PARALLEL with app.py (which produces frames in Redis).
Consumes frames from the Redis queue, processes them with YOLOv4-tiny and exposes
two MJPEG streams on port 5002:
  - /video_feed : original stream (without YOLO)
  - /yolo_feed  : stream with YOLO bounding boxes and labels

Decoupled detection architecture (two separate threads):
  Thread 1 (_consume_frames): reads frames from Redis at maximum rate
  Thread 2 (_yolo_processing): processes YOLO at YOLO_FPS fps, independently
  Flask Thread: serves the stream at STREAM_FPS, using the latest available frame

This separation ensures a fluid stream even when YOLO inference is slow.

Environment variables:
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
import gc
from threading import Thread, Lock
from flask import Flask, Response, jsonify, request
from flask_cors import CORS
from redis import ConnectionPool, Redis
import os

REDIS_CONFIG = {
    "server": os.getenv('REDIS_HOST', 'localhost'),
    "passwd": os.getenv('REDIS_PASSWORD', ''),
    "port":   int(os.getenv('REDIS_PORT', 6379)),
    "db":     0
}

YOLO_PORT         = 5002
REDIS_QUEUE_NAME  = "video"
IMAGE_SIZE        = (640, 480)

STREAM_FPS        = 25
YOLO_FPS          = 5
YOLO_INPUT_SIZE   = 256
FRAME_SKIP_CONSUME = 2
JPEG_QUALITY      = 70

gc.enable()
gc.set_threshold(700, 10, 10)

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = Flask(__name__)
CORS(app)

YOLO_MODEL    = None
YOLO_CLASSES  = []
YOLO_ENABLED  = False
YOLO_COLORS   = None


def load_yolo_model():
    """
    Loads the YOLOv4-tiny model from local files using OpenCV DNN.

    Searches for 'yolov4-tiny.weights', 'yolov4-tiny.cfg' and 'coco.names'
    in the current directory. Sets the backend to OpenCV CPU (compatible with RPi/PC).
    Generates a random color palette (fixed seed 42) for the 80 COCO classes.

    Sets the global variables YOLO_MODEL, YOLO_CLASSES, YOLO_COLORS.

    @return: True if the model was loaded successfully, False otherwise
    @rtype: bool
    """
    global YOLO_MODEL, YOLO_CLASSES, YOLO_COLORS

    try:
        weights_path = "yolov4-tiny.weights"
        config_path  = "yolov4-tiny.cfg"
        names_path   = "coco.names"

        if not all(os.path.exists(p) for p in [weights_path, config_path, names_path]):
            logger.warning("⚠️  YOLO model files missing")
            return False

        with open(names_path, 'r') as f:
            YOLO_CLASSES = [line.strip() for line in f.readlines()]

        logger.info("Loading YOLO...")
        YOLO_MODEL = cv2.dnn.readNet(weights_path, config_path)
        YOLO_MODEL.setPreferableBackend(cv2.dnn.DNN_BACKEND_OPENCV)
        YOLO_MODEL.setPreferableTarget(cv2.dnn.DNN_TARGET_CPU)

        np.random.seed(42)
        YOLO_COLORS = np.random.uniform(60, 255, size=(len(YOLO_CLASSES), 3))

        logger.info(f"✅ YOLO loaded! {len(YOLO_CLASSES)} classes")
        return True
    except Exception as e:
        logger.error(f"YOLO load failed: {e}")
        return False


def compute_detections(frame, confidence_threshold=0.5, nms_threshold=0.4):
    """
    Runs YOLOv4-tiny inference on a frame and returns detections filtered by NMS.

    Resizes the input to YOLO_INPUT_SIZE x YOLO_INPUT_SIZE for speed,
    runs the forward pass on YOLO output layers and applies Non-Maximum Suppression
    to eliminate duplicate bounding boxes.

    @param frame:                the BGR frame to process (numpy array)
    @type frame:                 numpy.ndarray
    @param confidence_threshold: minimum confidence threshold for a detection (0-1)
    @type confidence_threshold:  float
    @param nms_threshold:        NMS threshold for suppressing overlapping boxes (0-1)
    @type nms_threshold:         float
    @return: list of detections, each as dict {'box': (x,y,w,h), 'class_id': int, 'confidence': float}
    @rtype: list[dict]
    """
    if YOLO_MODEL is None:
        return []

    height, width = frame.shape[:2]

    blob = cv2.dnn.blobFromImage(
        frame, 1/255.0, (YOLO_INPUT_SIZE, YOLO_INPUT_SIZE),
        swapRB=True, crop=False
    )

    YOLO_MODEL.setInput(blob)
    layer_names = YOLO_MODEL.getLayerNames()
    output_layers = [layer_names[i - 1] for i in YOLO_MODEL.getUnconnectedOutLayers()]
    outputs = YOLO_MODEL.forward(output_layers)

    boxes, confidences, class_ids = [], [], []
    for output in outputs:
        for detection in output:
            scores = detection[5:]
            class_id = int(np.argmax(scores))
            confidence = float(scores[class_id])
            if confidence > confidence_threshold:
                cx = int(detection[0] * width)
                cy = int(detection[1] * height)
                w  = int(detection[2] * width)
                h  = int(detection[3] * height)
                x  = int(cx - w / 2)
                y  = int(cy - h / 2)
                boxes.append([x, y, w, h])
                confidences.append(confidence)
                class_ids.append(class_id)

    indices = cv2.dnn.NMSBoxes(boxes, confidences, confidence_threshold, nms_threshold)

    results = []
    if len(indices) > 0:
        for i in indices.flatten():
            results.append({
                'box':        tuple(boxes[i]),
                'class_id':   class_ids[i],
                'confidence': confidences[i],
            })
    return results


def draw_detections(frame, detections):
    """
    Draws YOLO detection bounding boxes and labels on the frame.

    Uses colors from the YOLO_COLORS palette (indexed by class_id).
    Adds a colored rectangle as background for the text label.

    @param frame:      the BGR frame to draw on (modified in-place)
    @type frame:       numpy.ndarray
    @param detections: list of detections returned by compute_detections()
    @type detections:  list[dict]
    @return: the frame with detections drawn
    @rtype: numpy.ndarray
    """
    if not detections or YOLO_COLORS is None:
        return frame

    for det in detections:
        x, y, w, h = det['box']
        cid        = det['class_id']
        label      = YOLO_CLASSES[cid] if cid < len(YOLO_CLASSES) else str(cid)
        conf       = det['confidence']
        color      = YOLO_COLORS[cid].tolist()

        cv2.rectangle(frame, (x, y), (x + w, y + h), color, 2)
        text = f"{label}: {conf:.2f}"
        (tw, th), bl = cv2.getTextSize(text, cv2.FONT_HERSHEY_SIMPLEX, 0.5, 2)
        cv2.rectangle(frame, (x, y - th - bl - 5), (x + tw, y), color, -1)
        cv2.putText(frame, text, (x, y - bl - 5),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 0, 0), 2)
    return frame


class RedisFrameConsumer:
    """
    Consumes frames from the Redis queue, runs YOLO detection and serves the MJPEG stream.

    Two daemon threads work in parallel:
      - _consume_frames: reads frames from Redis (non-destructive LRANGE)
        at maximum rate, with FRAME_SKIP_CONSUME to reduce CPU load
      - _yolo_processing: processes the most recent frame with YOLO at YOLO_FPS

    Both threads use self._lock (threading.Lock) for thread-safe access
    to latest_frame and latest_detections.
    """

    def __init__(self):
        """
        Initializes the consumer and connects to Redis.

        @raises Exception: if the Redis connection fails
        """
        self.redis_db          = self._connect_redis()
        self.latest_frame      = None
        self.latest_detections = []
        self._running          = False
        self._lock             = Lock()
        self._frame_counter    = 0
        self._gc_counter       = 0

    def _connect_redis(self):
        """
        Creates a Redis connection with ConnectionPool and verifies availability.

        @return: Redis instance connected and verified (ping OK)
        @rtype: redis.Redis
        @raises Exception: if Redis is not available
        """
        pool = ConnectionPool(
            host=REDIS_CONFIG["server"],
            password=REDIS_CONFIG["passwd"],
            port=REDIS_CONFIG["port"],
            db=REDIS_CONFIG["db"],
            max_connections=3,
            socket_keepalive=True, socket_timeout=5
        )
        rdb = Redis(connection_pool=pool)
        rdb.ping()
        logger.info("✅ Redis connected")
        return rdb

    def start(self):
        """
        Starts the daemon threads for consume and YOLO processing.

        The YOLO thread is started only if YOLO_MODEL was loaded successfully.

        @return: None
        @rtype: None
        """
        self._running = True
        Thread(target=self._consume_frames, daemon=True).start()
        if YOLO_MODEL is not None:
            Thread(target=self._yolo_processing, daemon=True).start()
        logger.info("✅ Consumer started (decoupled detection)")

    def _consume_frames(self):
        """
        Thread for consuming frames from Redis (non-destructive with LRANGE).

        Reads the latest frame from the Redis queue every FRAME_SKIP_CONSUME iterations,
        decodes it from the raw numpy buffer and stores it thread-safely in latest_frame.
        Runs gc.collect() periodically (every 100 frames) to manage memory.

        @return: None (infinite loop)
        @rtype: None
        """
        logger.info(f"Reading from '{REDIS_QUEUE_NAME}' non-destructive")
        while self._running:
            try:
                self._frame_counter += 1
                if self._frame_counter % FRAME_SKIP_CONSUME != 0:
                    time.sleep(0.015)
                    continue

                frame_buf_list = self.redis_db.lrange(REDIS_QUEUE_NAME, -1, -1)
                if frame_buf_list and len(frame_buf_list) > 0:
                    frame_buf = frame_buf_list[0]
                    buffer_size = len(frame_buf)
                    frame_size  = IMAGE_SIZE[0] * IMAGE_SIZE[1] * 3
                    frames_count = buffer_size // frame_size

                    if buffer_size % frame_size == 0:
                        frames = np.reshape(
                            np.frombuffer(frame_buf, dtype=np.uint8),
                            (frames_count, IMAGE_SIZE[1], IMAGE_SIZE[0], 3)
                        )
                        with self._lock:
                            self.latest_frame = frames[0].copy()

                    self._gc_counter += 1
                    if self._gc_counter % 100 == 0:
                        gc.collect()
                else:
                    time.sleep(0.02)
            except Exception as e:
                logger.error(f"Consume error: {e}")
                time.sleep(0.1)

    def _yolo_processing(self):
        """
        Thread for YOLO processing at YOLO_FPS frames per second rate.

        Checks the YOLO_ENABLED flag before each processing: if YOLO
        is disabled, clears current detections and waits. Otherwise, makes
        a copy of the latest available frame, runs compute_detections() and
        updates latest_detections thread-safely.

        @return: None (infinite loop)
        @rtype: None
        """
        logger.info(f"YOLO thread: {YOLO_FPS} fps target, {YOLO_INPUT_SIZE}px input")
        while self._running:
            try:
                if not YOLO_ENABLED:
                    with self._lock:
                        self.latest_detections = []
                    time.sleep(0.5)
                    continue

                with self._lock:
                    frame_copy = self.latest_frame.copy() if self.latest_frame is not None else None

                if frame_copy is not None:
                    detections = compute_detections(frame_copy)
                    with self._lock:
                        self.latest_detections = detections
                    del frame_copy

                time.sleep(1.0 / YOLO_FPS)
            except Exception as e:
                logger.error(f"YOLO error: {e}")
                time.sleep(0.2)

    def get_jpeg(self, with_yolo=False):
        """
        Returns the most recent JPEG-compressed frame, with or without YOLO detections.

        If no frame is available, returns a black frame with the text
        "Asteptam frame...". Draws YOLO detections if with_yolo=True
        and YOLO is enabled.

        @param with_yolo: if True and YOLO is enabled, draws bounding boxes
        @type with_yolo:  bool
        @return: JPEG bytes of the processed frame
        @rtype: bytes | None
        """
        with self._lock:
            frame = self.latest_frame.copy() if self.latest_frame is not None else None
            detections = list(self.latest_detections)

        if frame is None:
            frame = np.zeros((IMAGE_SIZE[1], IMAGE_SIZE[0], 3), dtype=np.uint8)
            cv2.putText(frame, "Asteptam frame...", (20, 240),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 2)

        if with_yolo and YOLO_ENABLED:
            frame = draw_detections(frame, detections)

        ok, buf = cv2.imencode('.jpg', frame, [int(cv2.IMWRITE_JPEG_QUALITY), JPEG_QUALITY])
        return buf.tobytes() if ok else None

    def stop(self):
        """
        Stops the consumer threads and frees memory.

        @return: None
        @rtype: None
        """
        self._running = False
        gc.collect()


consumer = None


def generate_stream(with_yolo=False):
    """
    MJPEG generator that continuously delivers frames at STREAM_FPS.

    @param with_yolo: if True, includes YOLO detections in the stream
    @type with_yolo:  bool
    @return: bytes generator in multipart MJPEG format
    @rtype: Generator[bytes, None, None]
    """
    frame_interval = 1.0 / STREAM_FPS
    while True:
        if consumer is None:
            time.sleep(0.1); continue
        jpeg = consumer.get_jpeg(with_yolo=with_yolo)
        if jpeg:
            yield (b'--frame\r\n'
                   b'Content-Type: image/jpeg\r\n\r\n' + jpeg + b'\r\n')
        time.sleep(frame_interval)


@app.route('/video_feed')
def video_feed():
    """
    Endpoint for original MJPEG video stream (without YOLO detections).

    @return: MJPEG stream (mimetype: multipart/x-mixed-replace; boundary=frame)
    @rtype: flask.Response
    """
    return Response(generate_stream(with_yolo=False),
                    mimetype='multipart/x-mixed-replace; boundary=frame')


@app.route('/yolo_feed')
def yolo_feed():
    """
    Endpoint for MJPEG video stream with overlaid YOLO detections.

    @return: MJPEG stream with YOLO bounding boxes
    @rtype: flask.Response
    """
    return Response(generate_stream(with_yolo=True),
                    mimetype='multipart/x-mixed-replace; boundary=frame')


@app.route('/current_feed')
def current_feed():
    """
    Endpoint for video stream in the current YOLO state (enabled or disabled).

    @return: MJPEG stream with or without YOLO, depending on the YOLO_ENABLED state
    @rtype: flask.Response
    """
    return Response(generate_stream(with_yolo=YOLO_ENABLED),
                    mimetype='multipart/x-mixed-replace; boundary=frame')


@app.route('/toggle_yolo', methods=['POST', 'OPTIONS'])
def toggle_yolo():
    """
    Endpoint for enabling/disabling YOLO detection in real time.

    Also handles CORS preflight (OPTIONS). Accepts JSON with the 'enable' field (bool).
    If 'enable' is missing, toggles the current state.

    Optional JSON body: { "enable": true | false }

    @return: JSON with fields 'yolo_enabled' (bool) and 'yolo_available' (bool),
             or JSON 503 if the model was not loaded
    @rtype: flask.Response (application/json)
    """
    if request.method == 'OPTIONS':
        return '', 204
    global YOLO_ENABLED
    data = request.json or {}
    enable = data.get('enable', not YOLO_ENABLED)
    if YOLO_MODEL is None:
        return jsonify({"error": "YOLO model not loaded",
                        "yolo_available": False, "yolo_enabled": False}), 503
    YOLO_ENABLED = bool(enable)
    logger.info(f"YOLO {'ENABLED' if YOLO_ENABLED else 'DISABLED'}")
    return jsonify({"yolo_enabled": YOLO_ENABLED, "yolo_available": True})


@app.route('/status')
def status():
    """
    Endpoint for checking the YOLO consumer service status.

    @return: JSON with YOLO state, loaded classes, fps parameters and port
    @rtype: flask.Response (application/json)
    """
    return jsonify({
        "yolo_available": YOLO_MODEL is not None,
        "yolo_enabled":   YOLO_ENABLED,
        "classes_loaded": len(YOLO_CLASSES),
        "stream_fps":     STREAM_FPS,
        "yolo_fps":       YOLO_FPS,
        "yolo_input":     YOLO_INPUT_SIZE,
        "port":           YOLO_PORT,
    })


@app.route('/')
def index():
    """
    HTML dashboard endpoint for viewing streams in the browser.

    @return: HTML page with two video streams (original and YOLO) and model status
    @rtype: flask.Response (text/html)
    """
    return f"""
    <html><head><title>YOLO Consumer</title>
    <style>
      body{{font-family:Arial;background:#1a1a2e;color:#eee;padding:30px}}
      img{{border:2px solid #2476ff;border-radius:8px;max-width:640px}}
      .info{{background:#16213e;padding:14px;border-radius:8px;margin:14px 0}}
    </style></head>
    <body>
      <h1>🤖 YOLO Consumer (Decoupled detection)</h1>
      <div class="info">
        Stream: {STREAM_FPS} fps · YOLO inference: {YOLO_FPS} fps · Input: {YOLO_INPUT_SIZE}px<br>
        Model: {'✅ loaded' if YOLO_MODEL else '❌ missing'} · YOLO state: {'ON' if YOLO_ENABLED else 'OFF'}
      </div>
      <h2>Original</h2><img src="/video_feed">
      <h2>With YOLO</h2><img src="/yolo_feed">
    </body></html>
    """


def main():
    """
    Main entry point of the YOLO consumer service.

    Loads the YOLO model, initializes RedisFrameConsumer and starts
    the Flask server on YOLO_PORT (5002). On KeyboardInterrupt stops the consumer.

    @return: None
    @rtype: None
    """
    global consumer

    print("="*70)
    print("  YOLO Consumer — DECOUPLED DETECTION (fluid stream)")
    print("="*70)

    load_yolo_model()

    try:
        consumer = RedisFrameConsumer()
        consumer.start()
    except Exception as e:
        logger.error(f"Consumer failed: {e}")
        return

    print(f"\n🚀 http://0.0.0.0:{YOLO_PORT}/video_feed  (raw)")
    print(f"🤖 http://0.0.0.0:{YOLO_PORT}/yolo_feed   (with detection)")
    print(f"📊 http://0.0.0.0:{YOLO_PORT}/status\n")

    try:
        app.run(host='0.0.0.0', port=YOLO_PORT, threaded=True, use_reloader=False)
    except KeyboardInterrupt:
        consumer.stop()


if __name__ == "__main__":
    main()
