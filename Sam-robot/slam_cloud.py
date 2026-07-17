"""
SLAM (Simultaneous Localization and Mapping) module based on 3D point clouds.

Implements autonomous exploration of a mobile robot with 3 ultrasonic sensors
(left, front, right) and builds a colored point cloud of the surrounding environment.
The cloud can be exported in PLY format and previewed as a PNG image.

Exploration strategy:
  1. Full initial 360-degree scan (SPIN_SUBSTEPS substeps).
  2. "Wander" exploration: advance -> obstacle -> rotate -> repeat.
  3. At each step, sensors add vertical strips of points to the 3D cloud
     (POINTS_PER_RAY points per ray, distributed on the Z axis between Z_MIN_CM and Z_MAX_CM).
  4. Automatic wall interpolation between two consecutive measurements.
  5. After MAX_STEPS steps or on manual stop, _finalize() is called.

Color modes:
  - 'height' : colors come from the Z height (HSV gradient blue->red)
  - 'camera' : colors come from the camera frame pixels (if available)

@author: Farcas Alexandru
@version: 1.0
"""

import io
import math
import time
import random
import threading

try:
    from PIL import Image, ImageDraw
    PIL_OK = True
except ImportError:
    PIL_OK = False


def _hsv_to_rgb(h, s, v):
    """
    Converts a color from HSV space to RGB (0-255 per channel).

    Standard HSV->RGB conversion algorithm, without external dependencies.
    Used for generating the rainbow spectrum on the Z height axis.

    @param h: Hue in the range [0, 1)
    @type h: float
    @param s: Saturation in the range [0, 1]
    @type s: float
    @param v: Value (brightness) in the range [0, 1]
    @type v: float
    @return: tuple (R, G, B) with integer values in [0, 255]
    @rtype: tuple[int, int, int]
    """
    if s == 0:
        return int(v * 255), int(v * 255), int(v * 255)
    i = int(h * 6); f = h * 6 - i
    p = v * (1 - s); q = v * (1 - f * s); t = v * (1 - (1 - f) * s)
    i %= 6
    if   i == 0: r, g, b = v, t, p
    elif i == 1: r, g, b = q, v, p
    elif i == 2: r, g, b = p, v, t
    elif i == 3: r, g, b = p, q, v
    elif i == 4: r, g, b = t, p, v
    else:        r, g, b = v, p, q
    return int(r * 255), int(g * 255), int(b * 255)


def _height_rainbow(z, z_min=-25, z_max=45):
    """
    Calculates the RGB color of a 3D point based on its Z height.

    Maps the interval [z_min, z_max] to the HSV spectrum from blue (0.75)
    to red (0.0): low points are blue, high points are red.

    @param z:     the point height in centimeters
    @type z:      float
    @param z_min: minimum domain height (default -25 cm)
    @type z_min:  float
    @param z_max: maximum domain height (default 45 cm)
    @type z_max:  float
    @return: tuple (R, G, B) with integer values in [0, 255]
    @rtype: tuple[int, int, int]
    """
    t = (z - z_min) / max(z_max - z_min, 1)
    t = max(0.0, min(1.0, t))
    return _hsv_to_rgb(0.75 * (1 - t), 1.0, 1.0)


class PointCloudSLAM:
    """
    Autonomous exploration and SLAM mapping engine with 3D point cloud.

    Combines motor movements, ultrasonic sensor readings and
    (optionally) camera frames to build a colored 3D map.
    Exploration runs in a daemon thread, leaving Flask free.

    Class constants (configurable via subclassing):
      MAX_RANGE_CM / MIN_RANGE_CM     - valid sensor distance filter
      POINTS_PER_RAY                  - points per vertical ray
      OBSTACLE_FRONT_CM               - front obstacle stop threshold
      STEP_CM / STEP_DURATION         - step length and duration
      RANDOM_TURN_INTERVAL            - steps between random turns
      SPIN_SUBSTEPS                   - substeps for 360-degree rotation
      MAX_STEPS                       - maximum number of exploration steps
      CONTOUR_N_SECTORS               - sectors for contour extraction
      CONTOUR_PERCENTILE              - percentile for contour point selection
      VISITED_CELL_CM                 - grid cell size for deduplication
    """

    MAX_RANGE_CM = 250
    MIN_RANGE_CM = 8
    POINTS_PER_RAY = 6
    Z_MIN_CM = -25
    Z_MAX_CM = 45
    WALL_INTERP_MIN_GAP_CM     = 5
    WALL_INTERP_MAX_GAP_CM     = 100
    WALL_INTERP_POINTS_PER_GAP = 8

    OBSTACLE_FRONT_CM = 18
    STEP_CM           = 12
    STEP_DURATION     = 0.4

    RANDOM_TURN_INTERVAL = 25
    RANDOM_PICK_PROB     = 0.25

    SPIN_SUBSTEPS = 16
    MAX_STEPS     = 500

    CONTOUR_N_SECTORS  = 72
    CONTOUR_PERCENTILE = 0.90

    VISITED_CELL_CM = 20

    def __init__(self, sensors, motors, camera_reader, lcd=None, lcd_lock=None,
                 turn_90_dur=0.5):
        """
        Initializes the SLAM engine with the robot's peripherals.

        @param sensors:       dict with keys 'left', 'front', 'right';
                              each value is callable () -> float (distance in cm)
        @type sensors:        dict[str, Callable[[], float]]
        @param motors:        dict with keys 'forward', 'back', 'left', 'right', 'stop';
                              each value is callable () -> None
        @type motors:         dict[str, Callable[[], None]]
        @param camera_reader: CameraReader instance with get_latest_frame() method, or None
        @type camera_reader:  CameraReader | None
        @param lcd:           LCD_I2C instance for status display, or None
        @type lcd:            LCD_I2C | None
        @param lcd_lock:      threading.Lock associated with the LCD, or None
        @type lcd_lock:       threading.Lock | None
        @param turn_90_dur:   duration in seconds for a 90-degree turn
        @type turn_90_dur:    float
        """
        self.sensors       = sensors
        self.motors        = motors
        self.camera        = camera_reader
        self.lcd           = lcd
        self.lcd_lock      = lcd_lock
        self.turn_90_dur   = turn_90_dur
        self.turn_spin_dur = turn_90_dur / (90.0 / (360.0 / self.SPIN_SUBSTEPS))

        self._lock = threading.Lock()
        self.reset()

    def reset(self):
        """
        Resets the complete SLAM engine state to initial values.

        Clears the point cloud, robot position, mapping flag,
        exploration thread and all internal structures. Called
        automatically on initialization and at the start of each new session.

        @return: None
        @rtype: None
        """
        self.points       = []
        self.robot_x      = 0.0
        self.robot_y      = 0.0
        self.robot_angle  = 0.0
        self.is_mapping   = False
        self.progress     = 0
        self.color_mode   = 'height'
        self._step_count  = 0
        self._state       = "IDLE"
        self._thread      = None
        self._stop_flag   = threading.Event()
        self._last_hit    = {'left': None, 'front': None, 'right': None}
        self._visited     = set()
        self._steps_since_random = 0

    def _world_pos(self, sensor_offset_deg, distance_cm):
        """
        Calculates the world coordinates (X, Y) of a point detected by a sensor.

        Transforms the measured distance (with angular offset from the travel direction)
        into absolute coordinates taking into account the robot's position and orientation.

        @param sensor_offset_deg: sensor angular offset in degrees
                                  (-90 = left, 0 = front, 90 = right)
        @type sensor_offset_deg:  float
        @param distance_cm:       distance measured by the sensor in centimeters
        @type distance_cm:        float
        @return: world coordinates (wx, wy) of the detected point, in cm
        @rtype: tuple[float, float]
        """
        ang_rad = math.radians(self.robot_angle + sensor_offset_deg)
        wx = self.robot_x + distance_cm * math.sin(ang_rad)
        wy = self.robot_y + distance_cm * math.cos(ang_rad)
        return wx, wy

    def _color_for(self, sensor_offset_deg, frame, t_height, wz):
        """
        Determines the RGB color of a 3D point based on the active mode.

        In 'camera' mode: extracts the color of the corresponding pixel from the
        camera frame (column depends on sensor, row on relative height).
        In 'height' mode (or on failure): applies the rainbow gradient on Z.

        @param sensor_offset_deg: sensor angular offset (-90, 0, 90)
        @type sensor_offset_deg:  float
        @param frame:             current camera frame (numpy BGR) or None
        @type frame:              numpy.ndarray | None
        @param t_height:          normalized position on the Z axis [0=bottom, 1=top]
        @type t_height:           float
        @param wz:                absolute point height in centimeters
        @type wz:                 float
        @return: tuple (R, G, B) with values in [0, 255]
        @rtype: tuple[int, int, int]
        """
        if self.color_mode == 'camera' and frame is not None:
            try:
                h, w = frame.shape[:2]
                if sensor_offset_deg == 0:    cam_x = w // 2
                elif sensor_offset_deg < 0:   cam_x = w // 5
                else:                         cam_x = 4 * w // 5
                cam_y = int((1 - t_height) * (h - 1))
                cam_y = max(0, min(h - 1, cam_y))
                cam_x = max(0, min(w - 1, cam_x))
                b, g, r = frame[cam_y, cam_x][:3]
                return int(r), int(g), int(b)
            except Exception:
                pass
        return _height_rainbow(wz, self.Z_MIN_CM, self.Z_MAX_CM)

    def _add_strip(self, wx, wy, sensor_offset_deg, frame):
        """
        Adds a vertical strip of POINTS_PER_RAY 3D points to the point cloud.

        Generates uniformly distributed points on the Z axis between Z_MIN_CM and Z_MAX_CM,
        with the same X and Y coordinates. Thread-safe addition via self._lock.

        @param wx:                world X coordinate in centimeters
        @type wx:                 float
        @param wy:                world Y coordinate in centimeters
        @type wy:                 float
        @param sensor_offset_deg: sensor offset, used for camera color
        @type sensor_offset_deg:  float
        @param frame:             camera frame or None
        @type frame:              numpy.ndarray | None
        @return: None
        @rtype: None
        """
        for i in range(self.POINTS_PER_RAY):
            t  = i / max(self.POINTS_PER_RAY - 1, 1)
            wz = self.Z_MIN_CM + t * (self.Z_MAX_CM - self.Z_MIN_CM)
            color = self._color_for(sensor_offset_deg, frame, t, wz)
            with self._lock:
                self.points.append((wx, wy, wz, color[0], color[1], color[2]))

    def _interpolate(self, prev, curr, sensor_offset_deg, frame):
        """
        Interpolates WALL_INTERP_POINTS_PER_GAP strips between two consecutive measurements.

        Fills the gaps between two positions of the same sensor to create
        continuous wall surfaces in the point cloud.

        @param prev:              (wx, wy) of the previous measurement of the same sensor
        @type prev:               tuple[float, float]
        @param curr:              (wx, wy) of the current measurement
        @type curr:               tuple[float, float]
        @param sensor_offset_deg: sensor angular offset
        @type sensor_offset_deg:  float
        @param frame:             camera frame or None
        @type frame:              numpy.ndarray | None
        @return: None
        @rtype: None
        """
        n = self.WALL_INTERP_POINTS_PER_GAP
        for i in range(1, n):
            t  = i / n
            ix = prev[0] + (curr[0] - prev[0]) * t
            iy = prev[1] + (curr[1] - prev[1]) * t
            self._add_strip(ix, iy, sensor_offset_deg, frame)

    def _read_sensors(self):
        """
        Reads distances from all 3 ultrasonic sensors simultaneously.

        @return: triplet (dist_left, dist_front, dist_right) in cm,
                 or (None, None, None) on hardware error
        @rtype: tuple[float, float, float] | tuple[None, None, None]
        """
        try:
            return (
                self.sensors['left'](),
                self.sensors['front'](),
                self.sensors['right'](),
            )
        except Exception as e:
            print(f"[cloud-slam] sensor error: {e}")
            return None, None, None

    def _scan_and_collect(self):
        """
        Performs a sensor reading and adds valid points to the 3D cloud.

        Filters values outside [MIN_RANGE_CM, MAX_RANGE_CM],
        adds vertical strips for each valid sensor and interpolates
        walls between consecutive measurements if the gap is within the allowed range.

        @return: triplet (d_left, d_front, d_right) in cm,
                 or (None, None, None) on error
        @rtype: tuple[float, float, float] | tuple[None, None, None]
        """
        d_l, d_f, d_r = self._read_sensors()
        if d_l is None:
            return None, None, None
        frame = None
        if self.camera is not None:
            try: frame = self.camera.get_latest_frame()
            except Exception: pass

        for sensor_name, offset, dist in [
            ('left',  -90, d_l),
            ('front',   0, d_f),
            ('right',  90, d_r),
        ]:
            if not (self.MIN_RANGE_CM <= dist <= self.MAX_RANGE_CM):
                self._last_hit[sensor_name] = None
                continue
            wx, wy = self._world_pos(offset, dist)
            self._add_strip(wx, wy, offset, frame)
            prev = self._last_hit[sensor_name]
            if prev is not None:
                gap = math.hypot(wx - prev[0], wy - prev[1])
                if self.WALL_INTERP_MIN_GAP_CM < gap < self.WALL_INTERP_MAX_GAP_CM:
                    self._interpolate(prev, (wx, wy), offset, frame)
            self._last_hit[sensor_name] = (wx, wy)
        return d_l, d_f, d_r

    def _move_forward(self):
        """
        Executes one forward step and updates the robot's world position.

        Starts the FORWARD motors, waits STEP_DURATION seconds, stops,
        then updates (robot_x, robot_y) based on the current angle.
        Increments the step counter and marks the grid cell as visited.

        @return: None
        @rtype: None
        """
        self.motors['forward']()
        time.sleep(self.STEP_DURATION)
        self.motors['stop']()
        rad = math.radians(self.robot_angle)
        self.robot_x += self.STEP_CM * math.sin(rad)
        self.robot_y += self.STEP_CM * math.cos(rad)
        self._step_count += 1
        self._steps_since_random += 1
        cell = (int(self.robot_x / self.VISITED_CELL_CM),
                int(self.robot_y / self.VISITED_CELL_CM))
        self._visited.add(cell)

    def _turn_90(self, direction):
        """
        Executes a 90-degree turn and updates the robot's angle.

        Resets _last_hit after the turn to avoid erroneous interpolations
        between measurements taken before and after the turn.

        @param direction: 'left' for left, 'right' for right
        @type direction:  str
        @return: None
        @rtype: None
        """
        self.motors[direction]()
        time.sleep(self.turn_90_dur)
        self.motors['stop']()
        delta = -90 if direction == 'left' else 90
        self.robot_angle = (self.robot_angle + delta) % 360
        time.sleep(0.15)
        self._last_hit = {'left': None, 'front': None, 'right': None}

    def _spin_substep(self):
        """
        Executes one rotation substep for the 360-degree panoramic scan.

        Rotates the robot by (360 / SPIN_SUBSTEPS) degrees to the right
        and updates robot_angle.

        @return: None
        @rtype: None
        """
        self.motors['right']()
        time.sleep(self.turn_spin_dur)
        self.motors['stop']()
        self.robot_angle = (self.robot_angle + 360.0 / self.SPIN_SUBSTEPS) % 360
        time.sleep(0.05)

    def _full_spin_360(self):
        """
        Executes a full 360-degree rotation with continuous sensor scanning.

        At each substep reads sensors and adds points to the 3D cloud,
        ensuring a panoramic scan of the environment at the start of exploration.

        @return: None
        @rtype: None
        """
        self._last_hit = {'left': None, 'front': None, 'right': None}
        for _ in range(self.SPIN_SUBSTEPS):
            if self._stop_flag.is_set(): return
            self._scan_and_collect()
            self._spin_substep()
        self._scan_and_collect()
        self._last_hit = {'left': None, 'front': None, 'right': None}

    def _force_random_turn(self):
        """
        Executes a random turn (1 or 2 times, left or right).

        Called every RANDOM_TURN_INTERVAL steps to avoid
        repetitive loops and increase map coverage.

        @return: None
        @rtype: None
        """
        direction = random.choice(['left', 'right'])
        n_turns = random.choice([1, 1, 2])
        for _ in range(n_turns):
            if self._stop_flag.is_set(): return
            self._turn_90(direction)
        print(f"[cloud-slam] random turn: {direction} x{n_turns}")
        self._steps_since_random = 0

    def _set_lcd(self, line1, line2=""):
        """
        Displays a status message on the robot's I2C LCD display.

        Protected by lcd_lock to prevent conflicts with the battery
        monitoring thread. Failures are silently ignored.

        @param line1: text for row 1 (maximum 16 characters)
        @type line1:  str
        @param line2: text for row 2 (maximum 16 characters), default ''
        @type line2:  str
        @return: None
        @rtype: None
        """
        if self.lcd and self.lcd_lock:
            try:
                with self.lcd_lock:
                    self.lcd.clear()
                    self.lcd.print_text(line1[:16], 0, 0)
                    if self.lcd.rows >= 2:
                        self.lcd.print_text(line2[:16], 0, 1)
            except Exception:
                pass

    def _exploration_loop(self):
        """
        Main exploration loop, run in a daemon thread.

        Stages:
          1. INIT_SCAN: 360-degree panoramic scan at the initial position.
          2. WANDER: advance + obstacle avoidance until MAX_STEPS or stop_flag.
          3. _finalize(): stops motors and updates state.

        @return: None
        @rtype: None
        """
        self._state = "INIT_SCAN"
        self._set_lcd("SCAN INITIAL", "")
        time.sleep(0.5)
        self._full_spin_360()
        if self._stop_flag.is_set():
            self._finalize(); return

        self._state = "WANDER"
        self._steps_since_random = 0

        while not self._stop_flag.is_set() and self._step_count < self.MAX_STEPS:
            self.progress = min(99, int(self._step_count / self.MAX_STEPS * 100))
            self._set_lcd(f"WANDER {self.progress}%",
                          f"{len(self._visited)} celule")

            d_l, d_f, d_r = self._scan_and_collect()
            if d_l is None:
                time.sleep(0.2); continue

            if d_f <= self.OBSTACLE_FRONT_CM:
                if random.random() < self.RANDOM_PICK_PROB:
                    direction = random.choice(['left', 'right'])
                else:
                    direction = 'left' if d_l > d_r else 'right'
                self._turn_90(direction)
            else:
                self._move_forward()

            if self._steps_since_random >= self.RANDOM_TURN_INTERVAL:
                self._force_random_turn()

            time.sleep(0.05)

        self._finalize()

    def _finalize(self):
        """
        Finalizes the mapping session and displays final statistics.

        Stops motors, sets is_mapping=False, progress=100 and
        displays the point count on the LCD and in the console.

        @return: None
        @rtype: None
        """
        self.motors['stop']()
        self.is_mapping = False
        self.progress   = 100
        self._state     = "DONE"
        self._set_lcd("EXPLORARE OK!", f"{len(self.points)} puncte")
        print(f"[cloud-slam] FINAL: {len(self.points)} pts, "
              f"{self._step_count} pași, {len(self._visited)} celule unice")

    def _extract_contour(self):
        """
        Extracts the outer contour of the cloud via polar sectorization.

        Divides the space into CONTOUR_N_SECTORS angular sectors and selects
        from each sector the point at CONTOUR_PERCENTILE distance from the center
        (filters outliers). The result is a polygon of the map perimeter.

        @return: list of points (wx, wy, wz, r, g, b) forming the contour
        @rtype: list[tuple]
        """
        with self._lock:
            pts = list(self.points)
        if len(pts) < 10:
            return []

        cx = sum(p[0] for p in pts) / len(pts)
        cy = sum(p[1] for p in pts) / len(pts)

        n = self.CONTOUR_N_SECTORS
        sectors = [[] for _ in range(n)]
        for p in pts:
            dx = p[0] - cx
            dy = p[1] - cy
            d = math.hypot(dx, dy)
            if d < 1.0: continue
            angle = math.atan2(dy, dx)
            idx = int((angle + math.pi) / (2 * math.pi) * n) % n
            sectors[idx].append((d, p))

        contour = []
        for sector in sectors:
            if not sector: continue
            sector.sort(key=lambda t: t[0])
            pick = min(int(len(sector) * self.CONTOUR_PERCENTILE), len(sector) - 1)
            contour.append(sector[pick][1])
        return contour

    def _contour_with_walls(self):
        """
        Generates a point cloud with interpolated contour walls.

        Calls _extract_contour() and adds vertical strips plus
        interpolated points between consecutive points (gap < 200 cm), creating
        visible wall surfaces in a "box" shape.

        @return: list of points (wx, wy, wz, r, g, b) with walls
        @rtype: list[tuple]
        """
        contour_2d = self._extract_contour()
        if len(contour_2d) < 3:
            return []
        result = []
        for p in contour_2d:
            wx, wy = p[0], p[1]
            for i in range(self.POINTS_PER_RAY):
                t  = i / max(self.POINTS_PER_RAY - 1, 1)
                wz = self.Z_MIN_CM + t * (self.Z_MAX_CM - self.Z_MIN_CM)
                color = _height_rainbow(wz, self.Z_MIN_CM, self.Z_MAX_CM)
                result.append((wx, wy, wz, color[0], color[1], color[2]))

        for i in range(len(contour_2d)):
            a = contour_2d[i]
            b = contour_2d[(i + 1) % len(contour_2d)]
            gap = math.hypot(a[0] - b[0], a[1] - b[1])
            if gap > 200:
                continue
            n_interp = max(3, int(gap / 8))
            for k in range(1, n_interp):
                t  = k / n_interp
                ix = a[0] + (b[0] - a[0]) * t
                iy = a[1] + (b[1] - a[1]) * t
                for j in range(self.POINTS_PER_RAY):
                    tv  = j / max(self.POINTS_PER_RAY - 1, 1)
                    wz = self.Z_MIN_CM + tv * (self.Z_MAX_CM - self.Z_MIN_CM)
                    color = _height_rainbow(wz, self.Z_MIN_CM, self.Z_MAX_CM)
                    result.append((ix, iy, wz, color[0], color[1], color[2]))
        return result

    def start(self, color_mode='height'):
        """
        Starts a new SLAM mapping session in a daemon thread.

        Resets the state, sets the color mode and launches exploration.
        Fails if a session is already in progress.

        @param color_mode: color mode: 'height' or 'camera'
        @type color_mode:  str
        @return: (True, ok_message) on start, (False, error_message) if SLAM is already running
        @rtype: tuple[bool, str]
        """
        if self.is_mapping:
            return False, "Cloud SLAM deja în desfășurare"
        self.reset()
        self.color_mode = color_mode if color_mode in ('camera', 'height') else 'height'
        self.is_mapping = True
        self._stop_flag.clear()
        self._thread    = threading.Thread(target=self._exploration_loop, daemon=True)
        self._thread.start()
        return True, "Cloud SLAM pornit"

    def stop(self):
        """
        Signals the stop of the mapping session by setting the stop_flag.

        The exploration loop checks the flag at each iteration and
        calls _finalize() to stop motors cleanly.

        @return: (True, message) if SLAM was running, (False, message) if it was not
        @rtype: tuple[bool, str]
        """
        if not self.is_mapping:
            return False, "Cloud SLAM nu rulează"
        self._stop_flag.set()
        return True, "Cloud SLAM se oprește"

    def get_status(self):
        """
        Returns the current state of the SLAM session as a JSON-serializable dictionary.

        @return: dict with fields is_mapping, progress, state, color_mode,
                 point_count, step_count, max_steps, cells_visited,
                 robot_position (x, y), robot_angle
        @rtype: dict
        """
        return {
            "is_mapping":     self.is_mapping,
            "progress":       self.progress,
            "state":          self._state,
            "color_mode":     self.color_mode,
            "point_count":    len(self.points),
            "step_count":     self._step_count,
            "max_steps":      self.MAX_STEPS,
            "cells_visited":  len(self._visited),
            "robot_position": {"x": round(self.robot_x, 1), "y": round(self.robot_y, 1)},
            "robot_angle":    round(self.robot_angle, 1),
        }

    def export_ply_bytes(self, mode='contour'):
        """
        Exports the point cloud in PLY ASCII format, compatible with Meshlab/CloudCompare.

        'contour' mode: exports only the outer contour (visually cleaner).
        'area' mode: exports all collected points (denser, more realistic).
        Coordinates are converted from centimeters to meters (divided by 100).

        @param mode: 'contour' for outer contour, 'area' for the full cloud
        @type mode:  str
        @return: PLY file content encoded in UTF-8
        @rtype: bytes
        """
        if mode == 'contour':
            pts = self._contour_with_walls()
            comment = "Contour (post-processed wall outline)"
        else:
            with self._lock:
                pts = list(self.points)
            comment = "Full area cloud"

        header = (
            "ply\n"
            "format ascii 1.0\n"
            f"comment SAM-APR PointCloudSLAM v8 — {comment}\n"
            f"element vertex {len(pts)}\n"
            "property float x\n"
            "property float y\n"
            "property float z\n"
            "property uchar red\n"
            "property uchar green\n"
            "property uchar blue\n"
            "end_header\n"
        )
        body_lines = [
            f"{x/100:.4f} {y/100:.4f} {z/100:.4f} {r} {g} {b}"
            for x, y, z, r, g, b in pts
        ]
        return (header + "\n".join(body_lines)).encode("utf-8")

    def render_preview(self, view='top', mode='area', size=(800, 800)):
        """
        Generates a PNG preview image of the point cloud.

        Supports two projections:
          - 'top': top-down view, orthographic, auto-scaled
          - anything else: simple perspective with virtual camera

        In 'contour' mode also draws a white polygon over the contour.
        The robot's starting point (0, 0) is marked with a yellow circle.
        Requires Pillow; returns None if PIL is not available.

        @param view: 'top' for top-down view, anything else for perspective
        @type view:  str
        @param mode: 'area' for the full cloud, 'contour' for contour
        @type mode:  str
        @param size: image dimensions (W, H) in pixels
        @type size:  tuple[int, int]
        @return: PNG content as bytes, or None if Pillow is not installed
        @rtype: bytes | None
        """
        if not PIL_OK:
            return None

        W, H = size
        img  = Image.new('RGB', (W, H), (8, 14, 32))
        draw = ImageDraw.Draw(img, 'RGBA')

        for gx in range(0, W, 50):
            draw.line([(gx, 0), (gx, H)], fill=(20, 30, 60), width=1)
        for gy in range(0, H, 50):
            draw.line([(0, gy), (W, gy)], fill=(20, 30, 60), width=1)
        draw.line([(W//2, 0), (W//2, H)], fill=(35, 50, 80), width=1)
        draw.line([(0, H//2), (W, H//2)], fill=(35, 50, 80), width=1)

        with self._lock:
            all_pts = list(self.points)

        if mode == 'contour':
            contour_2d = self._extract_contour()
            display_pts = self._contour_with_walls() if contour_2d else all_pts
            contour_line = contour_2d
        else:
            display_pts = all_pts
            contour_line = []

        if not display_pts:
            msg = ("Robotul scaneaza..." if self._state in ("INIT_SCAN", "WANDER")
                   else "Apasa Start scanare")
            draw.text((20, H // 2), msg, fill=(150, 200, 220))
            buf = io.BytesIO(); img.save(buf, format='PNG')
            return buf.getvalue()

        ref_pts = all_pts if all_pts else display_pts
        xs = [p[0] for p in ref_pts]
        ys = [p[1] for p in ref_pts]
        xs.append(0.0); ys.append(0.0)
        min_x, max_x = min(xs), max(xs)
        min_y, max_y = min(ys), max(ys)
        span = max(max_x - min_x, max_y - min_y, 80)
        cx_w = (max_x + min_x) / 2
        cy_w = (max_y + min_y) / 2

        if view == 'top':
            scale = (min(W, H) * 0.85) / span
            def project(x, y, z):
                px = int((x - cx_w) * scale + W / 2)
                py = int(-(y - cy_w) * scale + H / 2)
                return px, py, 0
        else:
            mean_z = sum(p[2] for p in display_pts) / len(display_pts)
            cam_x  = cx_w
            cam_y  = cy_w - span * 0.7
            cam_z  = mean_z + span * 0.5
            look_z = mean_z
            f      = min(W, H) * 0.6
            def project(x, y, z):
                dx = x - cam_x; dy = y - cam_y; dz = z - look_z
                if dy <= 5: return None
                px = int(W / 2 + dx * f / dy)
                py = int(H / 2 - dz * f / dy)
                return px, py, dy

        projected = []
        for p in display_pts:
            res = project(p[0], p[1], p[2])
            if res is None: continue
            px, py, depth = res
            if 0 <= px < W and 0 <= py < H:
                projected.append((px, py, depth, p[3], p[4], p[5]))
        if view != 'top':
            projected.sort(key=lambda t: -t[2])

        for px, py, depth, r, g, b in projected:
            draw.rectangle([px-1, py-1, px+1, py+1], fill=(r, g, b))

        if mode == 'contour' and view == 'top' and len(contour_line) >= 3:
            poly = []
            for p in contour_line:
                res = project(p[0], p[1], 0)
                if res: poly.append((res[0], res[1]))
            if len(poly) >= 3:
                poly.append(poly[0])
                draw.line(poly, fill=(255, 255, 255, 120), width=2)

        sp = project(0, 0, 0)
        if sp:
            sx, sy, _ = sp
            draw.ellipse([sx-3, sy-3, sx+3, sy+3], fill=(255, 240, 0))

        info = (f"{len(display_pts):,} pts | mode:{mode} | "
                f"{len(self._visited)} celule | {self._state}")
        draw.rectangle([8, H - 26, 8 + len(info) * 6, H - 8], fill=(0, 0, 0, 200))
        draw.text((12, H - 23), info, fill=(200, 220, 255))

        buf = io.BytesIO(); img.save(buf, format='PNG')
        return buf.getvalue()
