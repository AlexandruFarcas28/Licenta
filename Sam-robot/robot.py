"""
Main control server for the SAM robot.

Exposes a Flask server with REST endpoints for:
  - Motor control (start/stop, autonomous mode, manual mode, directional commands)
  - Reading ultrasonic sensors (left, front, right) and light sensor
  - MJPEG video streaming from the camera (via Redis + OpenCV)
  - SLAM control (start/stop/status/preview/download PLY)
  - Text-to-speech voice synthesis (espeak)
  - Battery monitoring (vcgencmd undervoltage)
  - I2C LCD 16x2 display

Hardware dependencies (Raspberry Pi):
  - RPi.GPIO : GPIO pin control (HC-SR04 sensors, L298N motors)
  - smbus2   : I2C communication with LCD PCF8574
  - redis    : reading camera frames from the Redis queue

@author: Farcas Alexandru
@version: 1.0
"""

from flask import Flask, request, jsonify, send_file, Response
from flask_cors import CORS
import RPi.GPIO as GPIO
import time
import threading
import subprocess
import math
import io
import os
import gc
import numpy as np

from slam_cloud import PointCloudSLAM

try:
    from PIL import Image, ImageDraw
    PIL_AVAILABLE = True
except ImportError:
    PIL_AVAILABLE = False
    print("PIL nu e instalat - harta nu va fi generata. Ruleaza: pip install Pillow")

try:
    import cv2
    CV2_AVAILABLE = True
except ImportError:
    CV2_AVAILABLE = False

try:
    import smbus2 as smbus
except ImportError:
    try:
        import smbus
    except ImportError:
        print("Eroare: pip install smbus2")
        import sys
        sys.exit(1)

try:
    from redis import ConnectionPool, Redis as RedisClient
    REDIS_AVAILABLE = True
except ImportError:
    REDIS_AVAILABLE = False

PORT_FLASK = 5001

LCD_ADDRESS = 0x27
LCD_COLS = 16
LCD_ROWS = 2

BATTERY_CHECK_INTERVAL = 30

SENSORS = {
    "left":  {"trig": 25, "echo": 8},
    "front": {"trig": 27, "echo": 17},
    "right": {"trig": 23, "echo": 24}
}

LIGHT_SENSOR = {"AO": 7, "DO": 1}

IN1, IN2 = 20, 21
IN3, IN4 = 16, 12

DURATION_FORWARD = 1.2
DURATION_BACK    = 1.0
DURATION_TURN    = 0.32

REDIS_CONFIG = {
    "server": os.getenv('REDIS_HOST', 'localhost'),
    "passwd": os.getenv('REDIS_PASSWORD', ''),
    "port":   int(os.getenv('REDIS_PORT', 6379)),
    "db":     0
}
REDIS_QUEUE_NAME = "video"
IMAGE_SIZE       = (640, 480)


class LCD_I2C:
    """
    Driver for a 16x2 (or 20x4) alphanumeric LCD display with I2C interface via PCF8574.

    Communicates with the I2C expander in 4-bit (nibble) mode, respecting the
    standard timing of the HD44780 controller. Supports backlight, cursor positioning,
    text display and transliteration of Romanian characters (without Unicode diacritics
    because the standard HD44780 does not include them in ROM).
    """

    def __init__(self, address=0x27, bus_number=1, cols=16, rows=2):
        """
        Initializes the LCD and executes the HD44780 initialization sequence.

        @param address:    I2C address of the PCF8574 expander (default 0x27)
        @type address:     int
        @param bus_number: I2C bus number (1 on Raspberry Pi 3/4)
        @type bus_number:  int
        @param cols:       number of columns (16 or 20)
        @type cols:        int
        @param rows:       number of rows (2 or 4)
        @type rows:        int
        """
        self.address = address
        self.bus = smbus.SMBus(bus_number)
        self.cols = cols
        self.rows = rows
        self.backlight_state = 0x08
        print(f"Initializez LCD {cols}x{rows} la adresa 0x{address:02X}...")
        time.sleep(0.1)
        self.lcd_init()
        print(f"LCD {cols}x{rows} initializat!")

    def lcd_init(self):
        """
        Executes the hardware initialization sequence of the HD44780 controller in 4-bit mode.

        Sends the standard reset and configuration commands (function set 4-bit,
        display on, entry mode set) with the correct timing required by the datasheet.

        @return: None
        @rtype: None
        """
        time.sleep(0.05)
        self.write_nibble(0x30, 0x00); time.sleep(0.005)
        self.write_nibble(0x30, 0x00); time.sleep(0.001)
        self.write_nibble(0x30, 0x00); time.sleep(0.001)
        self.write_nibble(0x20, 0x00); time.sleep(0.001)
        self.write_command(0x28); time.sleep(0.001)
        self.write_command(0x0C); time.sleep(0.001)
        self.write_command(0x06); time.sleep(0.001)
        self.write_command(0x01); time.sleep(0.002)

    def write_command(self, cmd):
        """
        Sends a command (RS=0) to the HD44780 controller in two nibbles.

        @param cmd: HD44780 command byte (e.g. 0x01 = clear, 0x80 = set DDRAM)
        @type cmd:  int
        @return: None
        @rtype: None
        """
        self.write_nibble(cmd & 0xF0, 0x00)
        self.write_nibble((cmd << 4) & 0xF0, 0x00)
        time.sleep(0.001)

    def write_data(self, data):
        """
        Sends a data byte (RS=1, ASCII character) to the HD44780 controller.

        @param data: ASCII code of the character to display (32-126)
        @type data:  int
        @return: None
        @rtype: None
        """
        self.write_nibble(data & 0xF0, 0x01)
        self.write_nibble((data << 4) & 0xF0, 0x01)
        time.sleep(0.0005)

    def write_nibble(self, data, rs):
        """
        Sends the upper half of a byte on the I2C bus via PCF8574.

        Generates the required Enable (E) pulse: writes the byte with E=1, waits,
        then rewrites with E=0. The backlight bit is included in every write.

        @param data: upper nibble (bit7-bit4) of the byte to send, left-aligned
        @type data:  int
        @param rs:   Register Select: 0 = command, 1 = data
        @type rs:    int
        @return: None
        @rtype: None
        """
        byte_data = data | self.backlight_state | rs
        self.bus.write_byte(self.address, byte_data | 0x04); time.sleep(0.0005)
        self.bus.write_byte(self.address, byte_data & ~0x04); time.sleep(0.0005)

    def clear(self):
        """
        Clears all displayed content and moves the cursor to position (0, 0).

        @return: None
        @rtype: None
        """
        self.write_command(0x01); time.sleep(0.002)

    def set_cursor(self, col, row):
        """
        Positions the cursor at the specified column and row.

        @param col: column (0-indexed, 0..cols-1)
        @type col:  int
        @param row: row (0-indexed, 0..rows-1)
        @type row:  int
        @return: None
        @rtype: None
        """
        row_offsets = [0x00, 0x40, 0x14, 0x54]
        if row < len(row_offsets):
            self.write_command(0x80 | (col + row_offsets[row]))
        time.sleep(0.001)

    def print_text(self, text, col=0, row=0):
        """
        Displays a text string starting at position (col, row).

        Transliterates Romanian diacritics to ASCII equivalents because
        the standard HD44780 ROM does not contain these characters. Displays at most
        (cols - col) characters, ignoring non-printable characters.

        @param text: the text to display
        @type text:  str
        @param col:  start column (0-indexed)
        @type col:   int
        @param row:  start row (0-indexed)
        @type row:   int
        @return: None
        @rtype: None
        """
        self.set_cursor(col, row)
        text = text.replace('ă','a').replace('â','a').replace('î','i')
        text = text.replace('ș','s').replace('ț','t').replace('Ă','A')
        text = text.replace('Â','A').replace('Î','I').replace('Ș','S').replace('Ț','T')
        for char in text[:self.cols - col]:
            if 32 <= ord(char) <= 126:
                self.write_data(ord(char))

    def display_startup(self):
        """
        Displays the startup message "SAM Robot / Initializare..." for 2 seconds.

        @return: None
        @rtype: None
        """
        self.clear()
        self.print_text("SAM Robot", 0, 0)
        if self.rows >= 2:
            self.print_text("Initializare...", 0, 1)
        time.sleep(2)


GPIO.setmode(GPIO.BCM)
GPIO.setwarnings(False)

for key in SENSORS:
    GPIO.setup(SENSORS[key]["trig"], GPIO.OUT)
    GPIO.setup(SENSORS[key]["echo"], GPIO.IN)

GPIO.setup(LIGHT_SENSOR["AO"], GPIO.IN, pull_up_down=GPIO.PUD_DOWN)
GPIO.setup(LIGHT_SENSOR["DO"], GPIO.IN, pull_up_down=GPIO.PUD_DOWN)

for pin in [IN1, IN2, IN3, IN4]:
    GPIO.setup(pin, GPIO.OUT)

lcd = LCD_I2C(address=LCD_ADDRESS, cols=LCD_COLS, rows=LCD_ROWS)
lcd_lock = threading.Lock()
lcd.display_startup()


def battery_monitor():
    """
    Daemon thread for battery monitoring via vcgencmd (Raspberry Pi).

    Checks every BATTERY_CHECK_INTERVAL seconds for undervoltage
    using the 'vcgencmd get_throttled' command. If undervoltage is detected
    (current or past), displays a warning on the LCD and starts espeak voice output.
    Otherwise, displays "SAM Robot / Baterie OK" on the LCD.

    @return: None (infinite loop, does not return)
    @rtype: None
    """
    while True:
        try:
            out = subprocess.check_output(['vcgencmd', 'get_throttled']).decode()
            val = int(out.strip().split('=')[1], 16)
            uv_now  = bool(val & 0x1)
            uv_ever = bool(val & 0x10000)

            with lcd_lock:
                lcd.clear()
                if uv_now or uv_ever:
                    lcd.print_text("BATERIE APROAPE", 0, 0)
                    if lcd.rows >= 2:
                        lcd.print_text("DESCARCATA!", 0, 1)
                    print("[BATERIE] !! ALERTA — Pi detecteaza undervoltage")
                    subprocess.Popen(
                        'espeak -vmb-en1 "Warning, battery low" --stdout | paplay',
                        shell=True
                    )
                else:
                    lcd.print_text("SAM Robot", 0, 0)
                    if lcd.rows >= 2:
                        lcd.print_text("Baterie OK", 0, 1)
        except Exception as e:
            print(f"[BATERIE] Eroare la verificare: {e}")

        time.sleep(BATTERY_CHECK_INTERVAL)


battery_thread = threading.Thread(target=battery_monitor, daemon=True)
battery_thread.start()


def get_distance(trig, echo):
    """
    Measures the distance to an obstacle using an HC-SR04 ultrasonic sensor.

    Sends a 10-microsecond pulse on the TRIG pin, measures the duration
    of the ECHO pulse and calculates the distance using the formula: d = (t * 34300) / 2.
    Limits the maximum distance to 400 cm and uses a 40 ms timeout
    to avoid blocking on faulty sensors.

    @param trig: BCM GPIO pin number for TRIG
    @type trig:  int
    @param echo: BCM GPIO pin number for ECHO
    @type echo:  int
    @return: measured distance in centimeters (maximum 400 cm)
    @rtype: float
    """
    GPIO.output(trig, True)
    time.sleep(0.00001)
    GPIO.output(trig, False)
    start = stop_t = time.time()
    timeout = start + 0.04
    while GPIO.input(echo) == 0 and time.time() < timeout:
        start = time.time()
    while GPIO.input(echo) == 1 and time.time() < timeout:
        stop_t = time.time()
    distance = ((stop_t - start) * 34300) / 2
    return distance if distance < 400 else 400


def get_light_level():
    """
    Reads the ambient light level via the digital light sensor.

    Reads the sensor's DO pin 3 times and determines the majority state
    to reduce noise. DO=HIGH (1) means darkness, DO=LOW (0) means light.

    @return: 'intunecos' if at least 2 out of 3 readings are HIGH, otherwise 'luminos'
    @rtype: str
    """
    readings = [GPIO.input(LIGHT_SENSOR["DO"]) for _ in range(3)]
    dark = sum(readings) >= 2
    return "intunecos" if dark else "luminos"


def move_forward():
    """
    Starts both motors in the FORWARD direction (IN1=HIGH, IN2=LOW, IN3=LOW, IN4=HIGH).

    @return: None
    @rtype: None
    """
    GPIO.output(IN1, True);  GPIO.output(IN2, False)
    GPIO.output(IN3, False); GPIO.output(IN4, True)


def move_right():
    """
    Starts the motors for RIGHT rotation (left motor forward, right motor backward).

    @return: None
    @rtype: None
    """
    GPIO.output(IN1, False); GPIO.output(IN2, True)
    GPIO.output(IN3, False); GPIO.output(IN4, True)


def move_left():
    """
    Starts the motors for LEFT rotation (right motor forward, left motor backward).

    @return: None
    @rtype: None
    """
    GPIO.output(IN1, True);  GPIO.output(IN2, False)
    GPIO.output(IN3, True);  GPIO.output(IN4, False)


def move_backward():
    """
    Starts both motors in the BACKWARD direction (IN1=LOW, IN2=HIGH, IN3=HIGH, IN4=LOW).

    @return: None
    @rtype: None
    """
    GPIO.output(IN1, False); GPIO.output(IN2, True)
    GPIO.output(IN3, True);  GPIO.output(IN4, False)


def stop():
    """
    Immediately stops both motors (all IN pins set to LOW).

    @return: None
    @rtype: None
    """
    for pin in [IN1, IN2, IN3, IN4]:
        GPIO.output(pin, False)


class CameraReader:
    """
    Video frame reader from the Redis queue, with JPEG re-encoding and periodic garbage collection.

    Runs in a separate daemon thread that consumes frames from Redis
    (non-destructive, via LRANGE) at a rate of max ~33fps (FRAME_SKIP reduces
    to effectively ~11fps to reduce CPU load). Compresses frames
    to JPEG and retains them in memory for streaming and snapshots.

    Class attributes:
      FRAME_SKIP    - processes 1 out of every FRAME_SKIP frames
      JPEG_QUALITY  - JPEG compression quality (0-100)
      _GC_INTERVAL  - runs gc.collect() every N processed frames
    """

    FRAME_SKIP   = 3
    JPEG_QUALITY = 70
    _GC_INTERVAL = 150

    def __init__(self):
        """
        Initializes the internal structures of the camera reader.

        @return: None
        @rtype: None
        """
        self._lock          = threading.Lock()
        self._latest_frame  = None
        self._latest_jpeg   = None
        self._frame_count   = 0
        self._running       = False
        self._thread        = None
        self._redis         = None
        self._redis_ok      = False

    def start(self):
        """
        Starts the daemon thread for reading frames from Redis.

        Does not start the thread if Redis or OpenCV are not available.

        @return: None
        @rtype: None
        """
        if not REDIS_AVAILABLE or not CV2_AVAILABLE:
            print("CameraReader: Redis sau OpenCV lipsesc, camera dezactivata")
            return
        self._running = True
        self._thread  = threading.Thread(target=self._run, daemon=True)
        self._thread.start()
        print("CameraReader: thread pornit")

    def _run(self):
        """
        Main loop of the camera reading thread.

        Connects to Redis, reads frames with LRANGE (non-destructive),
        decodes them from compressed JPEG, re-compresses with JPEG_QUALITY and
        retains them in self._latest_jpeg for streaming. Runs gc.collect()
        every _GC_INTERVAL processed frames.

        @return: None
        @rtype: None
        """
        try:
            pool = ConnectionPool(
                host     = REDIS_CONFIG["server"],
                port     = REDIS_CONFIG["port"],
                password = REDIS_CONFIG["passwd"] or None,
                db       = REDIS_CONFIG["db"],
                max_connections = 3
            )
            self._redis    = RedisClient(connection_pool=pool)
            self._redis.ping()
            self._redis_ok = True
            print("CameraReader: conectat la Redis (non-destructive)")
        except Exception as e:
            print(f"CameraReader: Redis indisponibil - {e}")
            return

        while self._running:
            try:
                self._frame_count += 1
                if self._frame_count % self.FRAME_SKIP != 0:
                    time.sleep(0.02)
                    continue

                raw_list = self._redis.lrange(REDIS_QUEUE_NAME, -1, -1)
                if not raw_list:
                    time.sleep(0.05)
                    continue

                raw = raw_list[0]
                np_arr = np.frombuffer(raw, dtype=np.uint8)
                frame  = cv2.imdecode(np_arr, cv2.IMREAD_COLOR)
                if frame is None:
                    time.sleep(0.05)
                    continue

                ret, jpeg_buf = cv2.imencode('.jpg', frame,
                    [int(cv2.IMWRITE_JPEG_QUALITY), self.JPEG_QUALITY])

                with self._lock:
                    self._latest_frame = frame
                    self._latest_jpeg  = jpeg_buf.tobytes() if ret else None

                if self._frame_count % self._GC_INTERVAL == 0:
                    gc.collect()

                time.sleep(0.03)

            except Exception as e:
                print(f"CameraReader error: {e}")
                time.sleep(1)

    def is_available(self):
        """
        Checks whether the camera is available and has received at least one frame.

        @return: True if Redis is connected and a valid frame exists, False otherwise
        @rtype: bool
        """
        return self._redis_ok and self._latest_frame is not None

    def get_latest_frame(self):
        """
        Returns a copy of the most recent frame as a BGR numpy array.

        @return: copy of the frame (numpy array H x W x 3 BGR), or None if unavailable
        @rtype: numpy.ndarray | None
        """
        with self._lock:
            return self._latest_frame.copy() if self._latest_frame is not None else None

    def get_jpeg_bytes(self):
        """
        Returns the most recent JPEG-compressed frame as bytes, for MJPEG streaming.

        @return: JPEG bytes, or None if no frame is available
        @rtype: bytes | None
        """
        with self._lock:
            return self._latest_jpeg

    def snapshot_bytes(self):
        """
        Captures a higher-quality snapshot directly from Redis (JPEG quality 85).

        Unlike get_jpeg_bytes(), this method reads directly
        from Redis and re-compresses at higher quality, suitable for
        image save/download.

        @return: JPEG bytes at quality 85, or None on error/unavailability
        @rtype: bytes | None
        """
        if not self.is_available():
            return None
        try:
            raw_list = self._redis.lrange(REDIS_QUEUE_NAME, -1, -1)
            if not raw_list:
                return None
            raw    = raw_list[0]
            np_arr = np.frombuffer(raw, dtype=np.uint8)
            frame  = cv2.imdecode(np_arr, cv2.IMREAD_COLOR)
            if frame is None:
                return None
            ret, buf = cv2.imencode('.jpg', frame,
                [int(cv2.IMWRITE_JPEG_QUALITY), 85])
            return buf.tobytes() if ret else None
        except Exception as e:
            print(f"CameraReader snapshot error: {e}")
            return None


camera = CameraReader()
camera.start()


current_mode      = "autonom"
manual_command    = None
robot_running     = False
obstacle_thread   = None


def obstacle_avoidance():
    """
    Main robot control loop (autonomous and manual), run in a thread.

    In 'autonom' mode: reads front and side sensors, avoids obstacles
    (rotates toward the direction with more space) and advances continuously.
    In 'manual' mode: executes the command from the global variable manual_command,
    waits for the preset duration and stops.
    In other modes (e.g. 'slam'): stops motors and waits.

    Global variables used: robot_running, current_mode, manual_command.

    @return: None (infinite loop until robot_running becomes False)
    @rtype: None
    """
    global robot_running, current_mode, manual_command
    moving_forward = False
    while robot_running:
        if current_mode == "autonom":
            dist_f = get_distance(**SENSORS["front"])
            dist_l = get_distance(**SENSORS["left"])
            dist_r = get_distance(**SENSORS["right"])
            print(f"Autonom - F:{dist_f:.1f} L:{dist_l:.1f} R:{dist_r:.1f}")
            if dist_f < 22:
                stop()
                moving_forward = False
                time.sleep(0.5)
                move_left() if dist_l > dist_r else move_right()
                time.sleep(DURATION_TURN)
                stop()
            else:
                if not moving_forward:
                    move_forward()
                    moving_forward = True
                time.sleep(0.05)
        elif current_mode == "manual":
            if manual_command:
                print(f"Comanda manuala: {manual_command}")
                if manual_command == "forward":
                    move_forward(); time.sleep(DURATION_FORWARD)
                elif manual_command == "back":
                    move_backward(); time.sleep(DURATION_BACK)
                elif manual_command == "left":
                    move_left(); time.sleep(DURATION_TURN)
                elif manual_command == "right":
                    move_right(); time.sleep(DURATION_TURN)
                stop()
                manual_command = None
            else:
                stop()
            time.sleep(0.05)
        else:
            stop()
            time.sleep(0.1)
    stop()


slam = PointCloudSLAM(
    sensors = {
        'left':  lambda: get_distance(**SENSORS["left"]),
        'front': lambda: get_distance(**SENSORS["front"]),
        'right': lambda: get_distance(**SENSORS["right"]),
    },
    motors = {
        'forward':  move_forward,
        'back':     move_backward,
        'left':     move_left,
        'right':    move_right,
        'stop':     stop,
    },
    camera_reader = camera,
    lcd           = lcd,
    lcd_lock      = lcd_lock,
    turn_90_dur   = DURATION_TURN * 1.6,
)


app = Flask(__name__)
CORS(app)


@app.route('/light', methods=['GET', 'OPTIONS'])
def get_light():
    """
    Endpoint for reading the ambient light level.

    Also handles CORS preflight (OPTIONS).

    @return: JSON with fields 'light' ('intunecos'/'luminos') and 'raw' (GPIO value)
    @rtype: flask.Response (application/json)
    """
    if request.method == 'OPTIONS':
        return '', 204
    level = get_light_level()
    raw   = GPIO.input(LIGHT_SENSOR["DO"])
    print(f"[LIGHT] DO pin={raw} -> {level}")
    return jsonify({"light": level, "raw": raw})


def _generate_camera_stream():
    """
    MJPEG generator that delivers JPEG frames continuously at ~15fps.

    Uses CameraReader.get_jpeg_bytes() and yields frames
    in the multipart/x-mixed-replace format. If no frame is available,
    waits until the next iteration.

    @return: bytes generator (MJPEG chunks)
    @rtype: Generator[bytes, None, None]
    """
    while True:
        jpeg = camera.get_jpeg_bytes()
        if jpeg is not None:
            yield (b'--frame\r\n'
                   b'Content-Type: image/jpeg\r\n\r\n' + jpeg + b'\r\n')
        time.sleep(1 / 15)


@app.route('/camera/feed')
def camera_feed():
    """
    Endpoint for continuous MJPEG video stream from the robot camera.

    @return: MJPEG stream (mimetype: multipart/x-mixed-replace), or JSON 503
    @rtype: flask.Response
    """
    if not camera.is_available():
        return jsonify({"error": "Camera indisponibila"}), 503
    return Response(_generate_camera_stream(),
                    mimetype='multipart/x-mixed-replace; boundary=frame')


@app.route('/camera/snapshot', methods=['GET'])
def camera_snapshot():
    """
    Endpoint for downloading a high-quality JPEG snapshot from the camera.

    @return: JPEG image file, or JSON 503 if the camera is unavailable
    @rtype: flask.Response
    """
    if not camera.is_available():
        return jsonify({"error": "Camera indisponibila"}), 503
    jpeg = camera.snapshot_bytes()
    if jpeg is None:
        return jsonify({"error": "Frame indisponibil"}), 503
    return send_file(io.BytesIO(jpeg), mimetype='image/jpeg',
                     as_attachment=False, download_name='snapshot.jpg')


@app.route('/camera/status', methods=['GET'])
def camera_status():
    """
    Endpoint for checking the camera system status.

    @return: JSON with fields 'available', 'redis_queue', 'mode'
    @rtype: flask.Response (application/json)
    """
    return jsonify({
        "available":   camera.is_available(),
        "redis_queue": REDIS_QUEUE_NAME,
        "mode":        "non-destructive (LRANGE)"
    })


@app.route('/command', methods=['POST'])
def command():
    """
    Main robot control endpoint.

    Processes text commands sent by the mobile application:
      - 'say:<text>'     : voice synthesis via espeak
      - 'sensors'        : reads and returns all sensor data
      - 'mode:autonom'   : switches to autonomous navigation mode
      - 'mode:manual'    : switches to manual control mode
      - 'start'          : starts the robot in autonomous mode
      - 'stop'           : stops the robot
      - 'sus'/'inainte'  : move forward (with front obstacle check)
      - 'jos'/'spate'    : move backward
      - 'stanga'         : rotate left
      - 'dreapta'        : rotate right

    Movement commands are automatically blocked if SLAM is active,
    except for 'say:' and 'sensors' commands.

    Expected JSON body: { "command": "<command_text>" }

    @return: JSON with fields 'status' and 'msg', or HTTP 423 if SLAM is active
    @rtype: flask.Response (application/json)
    """
    global current_mode, manual_command, robot_running, obstacle_thread

    data = request.json
    cmd  = data.get('command', '')
    print(f"Primit: {cmd}")

    if slam.is_mapping:
        if not cmd.startswith("say:") and cmd != "sensors":
            print(f"[BLOCAT-SLAM] Comanda '{cmd}' respinsa (SLAM activ)")
            return jsonify({
                "status": "blocked",
                "msg": "🚫 SLAM activ — opreste mai intai scanarea din tabul SLAM."
            }), 423

    if cmd.startswith("say:"):
        text = cmd[len("say:"):].strip()
        subprocess.Popen(f'espeak -vmb-en1 "{text}" --stdout | paplay', shell=True)
        return jsonify({"status": "ok", "msg": f"(voce) {text}"})

    if cmd == "sensors":
        dist_f = get_distance(**SENSORS["front"])
        dist_l = get_distance(**SENSORS["left"])
        dist_r = get_distance(**SENSORS["right"])
        light_level = get_light_level()
        return jsonify({"status": "ok", "data": {
            "distances": {
                "front": f"{dist_f:.1f}cm",
                "left":  f"{dist_l:.1f}cm",
                "right": f"{dist_r:.1f}cm"
            },
            "light": light_level
        }})

    if cmd == "mode:autonom":
        current_mode   = "autonom"
        manual_command = None
        time.sleep(1)
        return jsonify({"status": "ok", "msg": "Trecut pe autonom"})

    elif cmd == "mode:manual":
        current_mode   = "manual"
        manual_command = None
        time.sleep(1)
        return jsonify({"status": "ok", "msg": "Trecut pe manual"})

    if cmd == "start":
        robot_running  = True
        current_mode   = "autonom"
        manual_command = None
        if obstacle_thread is None or not obstacle_thread.is_alive():
            obstacle_thread = threading.Thread(target=obstacle_avoidance, daemon=True)
            obstacle_thread.start()
        return jsonify({"status": "ok", "msg": "Robot pornit in mod autonom"})

    elif cmd == "stop":
        stop()
        robot_running = False
        current_mode  = "manual"
        return jsonify({"status": "ok", "msg": "Robot oprit"})

    if current_mode == "manual":
        if cmd in ["sus", "inainte"]:
            dist = get_distance(**SENSORS["front"])
            if dist < 15:
                return jsonify({"status": "blocked", "msg": "Obstacol detectat in fata!"})
            manual_command = "forward"
        elif cmd in ["jos", "spate"]:
            manual_command = "back"
        elif cmd == "stanga":
            manual_command = "left"
        elif cmd == "dreapta":
            manual_command = "right"
        elif cmd == "stop":
            manual_command = "stop"
        return jsonify({"status": "ok", "msg": f"Comanda manuala: {cmd}"})

    return jsonify({"status": "ok", "msg": "Comanda ignorata, robotul e autonom"})


@app.route('/slam/start', methods=['POST', 'OPTIONS'])
def slam_start():
    """
    Endpoint for starting the SLAM mapping session.

    Stops the current robot movement, sets the 'slam' mode and starts
    the PointCloudSLAM engine. Accepts optional 'color_mode' parameter in the JSON body.

    Optional JSON body: { "color_mode": "height" | "camera" }

    @return: JSON with 'status' ok/error and 'msg', or HTTP 400 if SLAM is already running
    @rtype: flask.Response (application/json)
    """
    if request.method == 'OPTIONS':
        return '', 204
    global robot_running, current_mode
    robot_running = False
    current_mode  = "slam"
    stop()
    time.sleep(0.5)

    body       = request.json or {}
    color_mode = body.get('color_mode', 'height')

    ok, msg = slam.start(color_mode=color_mode)
    if ok:
        return jsonify({"status": "ok", "msg": msg})
    else:
        return jsonify({"status": "error", "msg": msg}), 400


@app.route('/slam/stop', methods=['POST', 'OPTIONS'])
def slam_stop():
    """
    Endpoint for stopping the SLAM mapping session.

    Signals the SLAM engine's stop_flag and switches the mode to 'manual'.

    @return: JSON with 'status' ok and 'msg'
    @rtype: flask.Response (application/json)
    """
    if request.method == 'OPTIONS':
        return '', 204
    global current_mode
    ok, msg = slam.stop()
    current_mode = "manual"
    return jsonify({"status": "ok", "msg": msg})


@app.route('/slam/status', methods=['GET'])
def slam_status():
    """
    Endpoint for querying the current state of the SLAM session.

    @return: JSON with the 'data' field containing the SLAM status dictionary
    @rtype: flask.Response (application/json)
    """
    return jsonify({"status": "ok", "data": slam.get_status()})


@app.route('/slam/preview', methods=['GET'])
def slam_preview():
    """
    Endpoint for previewing the SLAM point cloud as a PNG image.

    Optional query parameters:
      - view : 'top' (default) or 'perspective'
      - mode : 'area' (default) or 'contour'

    @return: PNG image, or JSON 404 if Pillow is not installed or the cloud is empty
    @rtype: flask.Response
    """
    view = request.args.get('view', 'top')
    mode = request.args.get('mode', 'area')
    img_bytes = slam.render_preview(view=view, mode=mode)
    if img_bytes is None:
        return jsonify({"error": "Pillow nu e instalat sau cloud gol"}), 404
    return send_file(io.BytesIO(img_bytes), mimetype='image/png',
                     as_attachment=False, download_name='slam_preview.png')


@app.route('/slam/download.ply', methods=['GET'])
def slam_download_ply():
    """
    Endpoint for downloading the SLAM point cloud in PLY ASCII format.

    Optional query parameter:
      - mode : 'contour' (default) or 'area'

    @return: PLY file for download (Content-Disposition: attachment)
    @rtype: flask.Response (application/octet-stream)
    """
    mode = request.args.get('mode', 'contour')
    ply_bytes = slam.export_ply_bytes(mode=mode)
    filename  = 'sam_apr_contour.ply' if mode == 'contour' else 'sam_apr_area.ply'
    return send_file(io.BytesIO(ply_bytes), mimetype='application/octet-stream',
                     as_attachment=True, download_name=filename)


def flask_thread():
    """
    Daemon thread for running the Flask server.

    Started in a separate thread so that the main loop (while True: sleep(1))
    remains active and can handle KeyboardInterrupt for GPIO cleanup.

    @return: None
    @rtype: None
    """
    app.run(host='0.0.0.0', port=PORT_FLASK, debug=False, use_reloader=False)


print(f"\n[ROBOT] Server Flask pe portul {PORT_FLASK}")
print(f"[ROBOT] SLAM Point Cloud: max {slam.MAX_STEPS} pasi, "
      f"{slam.POINTS_PER_RAY} pts/raza, turn_90={slam.turn_90_dur:.3f}s")
print(f"[ROBOT] Camera: {'Redis+OpenCV disponibile' if REDIS_AVAILABLE and CV2_AVAILABLE else 'indisponibila'}")
print(f"[ROBOT] Monitor baterie: verifica la {BATTERY_CHECK_INTERVAL}s")

t = threading.Thread(target=flask_thread, daemon=True)
t.start()

try:
    while True:
        time.sleep(1)
except KeyboardInterrupt:
    print("\n[ROBOT] Oprire...")
    stop()
    GPIO.cleanup()
    import os
    os._exit(0)
