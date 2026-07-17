# SAM-APR

Bachelor's degree project — assistant robot for mental health monitoring.

The project has 3 components that run separately, each on its own device:

| Component | Where it runs | Port |
|---|---|---|
| `SAM-APR/` | PC / Mac (server) + phone (app) | 3001 |
| `AI/` | PC / Mac | 5005 |
| `Sam-robot/` | Raspberry Pi | 5001, 5000, 5002 |

---

## 1. SAM-APR — Mobile App + Node.js Server

### Contents
- `src/server.js` — REST API with JWT authentication and SQLite database
- `src/` — React Native (Expo) app: screening, history, robot control, AI, SLAM

### Requirements
- Node.js >= 18
- Expo Go on your phone (or emulator)

### Setup
Copy `.env-exemple` to `.env` and fill in the IP addresses:
```
cp SAM-APR/.env-exemple SAM-APR/.env
```

Key variables:
- `EXPO_PUBLIC_API_URL` — IP of the machine running the server
- `EXPO_PUBLIC_ROBOT_URL` — IP of the Raspberry Pi
- `EXPO_PUBLIC_AI_URL` — IP of the AI server
- `JWT_SECRET` — random string of at least 32 characters
- `EXPO_PUBLIC_APP_SECRET` — exactly 32 characters, used for data encryption

### Run the server
```
cd SAM-APR/src
node server.js
```

### Run the mobile app
```
cd SAM-APR
npx expo start
```
Scan the QR code with Expo Go. After any change to `.env`, restart `expo start`.

---

## 2. AI — Artificial Intelligence Server

### Contents
- `llm.py` — Flask server: handles text commands and audio transcription
- Uses Groq Cloud API (requires internet) with fallback to a local GGUF model (offline)

### Requirements
```
pip install flask flask-cors python-dotenv requests faster-whisper ctransformers
```

### Setup
Copy `ai.env-exemple` to `ai.env` and fill in your values:
```
cp AI/ai.env-exemple AI/ai.env
```

Key variables:
- `GROQ_API_KEY` — your key from https://console.groq.com
- `MODEL_PATH` — absolute path to the `.gguf` model file (optional, for offline use)
- `PORT` — server port (default: 5005)

### Run
```
cd AI
python llm.py
```

### Endpoints
| Method | Path | Description |
|---|---|---|
| GET | `/ping` | Check if the server is running |
| POST | `/ai-command` | Send a command: `{ "command": "what time is it?" }` |
| POST | `/transcribe` | Send an audio file for transcription (field: `audio`) |

---

## 3. Sam-robot — Raspberry Pi Code

### Contents
- `robot.py` — main server: motors, sensors, SLAM, camera
- `slam_cloud.py` — SLAM engine (3D point cloud, PLY export)
- `CAMERA/app.py` — captures camera frames and pushes to Redis (port 5000)
- `CAMERA/yolo_consumer.py` — YOLO detection from Redis (port 5002)

### Hardware requirements
- Raspberry Pi 3B+ or 4
- L298N motor driver (pins: IN1=20, IN2=21, IN3=16, IN4=12)
- 3 HC-SR04 ultrasonic sensors (left GPIO25/8, front GPIO27/17, right GPIO23/24)
- Digital light sensor (DO=pin 1)
- I2C 16x2 LCD display at address 0x27
- USB or CSI camera

### Software requirements
```
pip install flask flask-cors RPi.GPIO smbus2 numpy opencv-python redis Pillow
```

### Redis setup
Redis must be running before starting the camera services:
```
docker run -d -p 6379:6379 redis
```
Copy `.env-exemple` to `.env`:
```
cp Sam-robot/.env-exemple Sam-robot/.env
```
Set `REDIS_HOST` if Redis is not running on localhost.

### Run the main server
```
cd Sam-robot
python robot.py
```
The server starts on port 5001.

### Run the camera (in separate terminals)
```
# Terminal 1 — camera producer -> Redis
cd Sam-robot/CAMERA
python app.py

# Terminal 2 — Redis consumer + YOLO detection
cd Sam-robot/CAMERA
python yolo_consumer.py
```

### Robot endpoints (port 5001)
| Method | Path | Description |
|---|---|---|
| POST | `/command` | Robot command: `start`, `stop`, `sus`, `jos`, `stanga`, `dreapta`, `say:<text>`, `sensors` |
| POST | `/slam/start` | Start SLAM mapping |
| POST | `/slam/stop` | Stop SLAM mapping |
| GET | `/slam/status` | Current SLAM status |
| GET | `/slam/preview` | PNG image of the map |
| GET | `/slam/download.ply` | Download 3D map in PLY format |
| GET | `/camera/feed` | Original MJPEG stream |
| GET | `/camera/snapshot` | Take a photo |
| GET | `/light` | Ambient light level |

### YOLO camera endpoints (port 5002)
| Method | Path | Description |
|---|---|---|
| GET | `/video_feed` | Stream without YOLO |
| GET | `/yolo_feed` | Stream with YOLO detection |
| POST | `/toggle_yolo` | Enable/disable YOLO: `{ "enable": true }` |
| GET | `/status` | YOLO service status |

---

## Recommended startup order

1. Start Redis on the Raspberry Pi
2. Run `python robot.py` on the Raspberry Pi
3. Run `python app.py` and `python yolo_consumer.py` on the Raspberry Pi (optional)
4. Run `python llm.py` on the PC
5. Run `node server.js` on the PC
6. Run `npx expo start` and connect your phone
