/**
 * @fileoverview Global configuration constants for the SAM-APR application.
 * Contains service URLs (read from Expo environment variables),
 * the color palette, the list of symptoms evaluated in screening, value labels
 * on the 1-6 scale, and days of the week in Romanian.
 * @author Farcas Alexandru
 */

/**
 * External service URLs, read from Expo environment variables
 * (EXPO_PUBLIC_ prefix). Must be configured in the .env file at the root
 * of the SAM-APR project before starting the application.
 *
 * @typedef {Object} ConfigObject
 * @property {string} API_URL         URL of the Express backend (authentication, screening, reminders).
 * @property {string} AI_BASE_URL     Base URL of the Flask AI server (for /transcribe).
 * @property {string} AI_URL          Full URL of the /ai-command endpoint.
 * @property {string} ROBOT_URL       URL of the robot's command endpoint.
 * @property {string} CAMERA_URL      URL of the normal MJPEG stream from the robot camera.
 * @property {string} CAMERA_YOLO_URL URL of the MJPEG stream with active YOLO detection.
 * @property {string} YOLO_API        URL of the YOLO API for toggle and status.
 * @property {string} SLAM_URL        URL of the SLAM service on the robot.
 */
export const CONFIG = {
  API_URL:         process.env.EXPO_PUBLIC_API_URL,
  AI_BASE_URL:     process.env.EXPO_PUBLIC_AI_BASE_URL,
  AI_URL:          process.env.EXPO_PUBLIC_AI_URL,
  ROBOT_URL:       process.env.EXPO_PUBLIC_ROBOT_URL,
  CAMERA_URL:      process.env.EXPO_PUBLIC_CAMERA_URL,
  CAMERA_YOLO_URL: process.env.EXPO_PUBLIC_CAMERA_YOLO_URL,
  YOLO_API:        process.env.EXPO_PUBLIC_YOLO_API,
  SLAM_URL:        process.env.EXPO_PUBLIC_SLAM_URL,
};

/**
 * Color palette of the SAM-APR application (dark navy/blue theme).
 * Used in all components and screens for visual consistency.
 *
 * @typedef {Object} ColorsObject
 * @property {string} mainBg    The main background color of screens.
 * @property {string} panelBg   The background of secondary panels/cards.
 * @property {string} cardBg    The background of individual cards.
 * @property {string} border    The color of borders and separators.
 * @property {string} accent    The main accent color (blue).
 * @property {string} accent2   The darker variant of the accent.
 * @property {string} accentBtn The color of accent buttons.
 * @property {string} danger    The error/danger color (red).
 * @property {string} textMain  The color of the main text.
 * @property {string} textMuted The color of secondary/inactive text.
 * @property {string} inputBg   The background of input fields.
 */
export const COLORS = {
  mainBg:    '#101827',
  panelBg:   '#162036',
  cardBg:    '#19213a',
  border:    '#25305a',
  accent:    '#2476ff',
  accent2:   '#365fa0',
  accentBtn: '#1b56bb',
  danger:    '#c95050',
  textMain:  '#f3f7fa',
  textMuted: '#7a8bb3',
  inputBg:   '#1c2643',
};

/**
 * List of the 14 symptoms evaluated in the depression screening questionnaire.
 * The order is the one displayed to the user in ScreeningScreen and used as
 * a key in the symptoms object of the encrypted result.
 *
 * @type {string[]}
 */
export const SYMPTOM_COLUMNS = [
  'Sleep', 'Appetite', 'Interest', 'Fatigue', 'Worthlessness',
  'Concentration', 'Agitation', 'Suicidal Ideation', 'Sleep Disturbance',
  'Aggression', 'Panic Attacks', 'Hopelessness', 'Restlessness', 'Low Energy',
];

/**
 * Mapping from the numeric value (1-6) of a symptom to the text label
 * displayed to the user in ScreeningScreen and PDF reports.
 *
 * @type {Object.<number, string>}
 */
export const VALUE_LABELS = {
  1: 'Not at all',
  2: 'Never',
  3: 'Rarely',
  4: 'Sometimes',
  5: 'Often',
  6: 'Always',
};

/**
 * Days of the week in Romanian, indexed from 0 (Sunday) to 6
 * (Saturday), following the JavaScript Date.getDay() convention. Used in
 * RemindersScreen and notifications.js.
 *
 * @type {string[]}
 */
export const DAYS_OF_WEEK = [
  'Duminică', 'Luni', 'Marți', 'Miercuri', 'Joi', 'Vineri', 'Sâmbătă',
];