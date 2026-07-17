/**
 * @fileoverview Express + SQLite backend for the SAM-APR application.
 * Handles JWT authentication (register/login/me), storage and
 * retrieval of mental health screenings (AES-encrypted),
 * CRUD for reminders with notifications sent vocally to the robot, and an
 * aggregated statistics endpoint. Also contains a periodic job (setInterval)
 * that checks active reminders and sends 'say:' commands to the robot.
 * @author Farcas Alexandru
 */

const express  = require('express');
const sqlite3  = require('sqlite3').verbose();
const bcrypt   = require('bcrypt');
const cors     = require('cors');
const jwt      = require('jsonwebtoken');
const path     = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const app  = express();
const PORT         = process.env.PORT;
const JWT_SECRET   = process.env.JWT_SECRET;
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN;

app.use(cors());
app.use(express.json());

const db = new sqlite3.Database(path.join(__dirname, process.env.DB_PATH), (err) => {
  if (err) {
    console.error('Eroare la conectarea la baza de date:', err);
  } else {
    console.log('Conectat la baza de date SQLite');
    initDatabase();
  }
});

/**
 * Initializes the SQLite database schema. Creates the 'users',
 * 'screenings' and 'reminders' tables if they do not exist. Adds the
 * 'repeat_type' and 'selected_days' columns to 'reminders' for compatibility
 * with older versions (ALTER TABLE ignores the error if the column already exists).
 *
 * @returns {void}
 */
function initDatabase() {
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      email TEXT UNIQUE,
      password_hash TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS screenings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      encrypted_data TEXT NOT NULL,
      state TEXT NOT NULL,
      avg_score REAL NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS reminders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      time TEXT NOT NULL,
      message TEXT NOT NULL,
      enabled BOOLEAN DEFAULT 1,
      repeat_type TEXT DEFAULT 'daily',
      selected_days TEXT DEFAULT '[0,1,2,3,4,5,6]',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `);

  db.run(`ALTER TABLE reminders ADD COLUMN repeat_type TEXT DEFAULT 'daily'`, () => {});
  db.run(`ALTER TABLE reminders ADD COLUMN selected_days TEXT DEFAULT '[0,1,2,3,4,5,6]'`, () => {});

  console.log('Tabele inițializate');
}

/**
 * Express middleware for verifying the JWT token from the Authorization
 * header (format: 'Bearer <token>'). On success, attaches
 * req.userId and req.username and calls next(). On missing or
 * invalid/expired token returns HTTP 401.
 *
 * @param {import('express').Request}  req  The Express request.
 * @param {import('express').Response} res  The Express response.
 * @param {Function}                   next The next function in the chain.
 * @returns {void}
 */
function authenticate(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token      = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7)
    : null;

  if (!token) {
    return res.status(401).json({ message: 'Lipsește token-ul de autentificare' });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.userId   = decoded.userId;
    req.username = decoded.username;
    next();
  } catch (e) {
    return res.status(401).json({ message: 'Token invalid sau expirat' });
  }
}

/**
 * Generates a signed JWT token for a given user, containing
 * the payload { userId, username } and the expiry configured in .env.
 *
 * @param {{ id: number, username: string }} user The user object.
 * @returns {string} The signed JWT token.
 */
function signTokenForUser(user) {
  return jwt.sign(
    { userId: user.id, username: user.username },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN }
  );
}

/**
 * POST /api/auth/register — Creates a new user account.
 * Validates the presence of username+password (min 6 characters), hashes the password
 * with bcrypt (cost 10) and returns user + JWT on successful creation.
 * Returns HTTP 400 on invalid data or duplicate username/email.
 *
 * @param {import('express').Request}  req  Body: { username, email?, password }
 * @param {import('express').Response} res  JSON: { message, user, token } | { message }
 */
app.post('/api/auth/register', async (req, res) => {
  try {
    const { username, email, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({ message: 'Username și parolă sunt obligatorii' });
    }
    if (password.length < 6) {
      return res.status(400).json({ message: 'Parola trebuie să aibă minim 6 caractere' });
    }

    const passwordHash = await bcrypt.hash(password, 10);

    db.run(
      'INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)',
      [username, email || null, passwordHash],
      function(err) {
        if (err) {
          if (err.message.includes('UNIQUE')) {
            return res.status(400).json({ message: 'Username sau email deja existent' });
          }
          return res.status(500).json({ message: 'Eroare la înregistrare' });
        }

       
        const userObj = {
          id: this.lastID,
          username,
          email: email || null,
        };
        const token = signTokenForUser(userObj);

        res.status(201).json({
          message: 'Cont creat cu succes',
          user:    userObj,
          token,
        });
      }
    );
  } catch (error) {
    console.error('Eroare register:', error);
    res.status(500).json({ message: 'Eroare server' });
  }
});

/**
 * POST /api/auth/login — Authenticates an existing user.
 * Compares the password with the hash in the database (bcrypt.compare). On success
 * returns the user object and a new JWT. On failure returns HTTP 401.
 *
 * @param {import('express').Request}  req  Body: { username, password }
 * @param {import('express').Response} res  JSON: { user, token } | { message }
 */
app.post('/api/auth/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ message: 'Username și parolă sunt obligatorii' });
    }

    db.get(
      'SELECT * FROM users WHERE username = ?',
      [username],
      async (err, user) => {
        if (err)   return res.status(500).json({ message: 'Eroare server' });
        if (!user) return res.status(401).json({ message: 'Credențiale invalide' });

        const valid = await bcrypt.compare(password, user.password_hash);
        if (!valid) return res.status(401).json({ message: 'Credențiale invalide' });

        const userObj = {
          id:        user.id,
          username:  user.username,
          email:     user.email,
          createdAt: user.created_at,
        };
        const token = signTokenForUser(userObj);

        res.json({ user: userObj, token });
      }
    );
  } catch (error) {
    console.error('Eroare login:', error);
    res.status(500).json({ message: 'Eroare server' });
  }
});

/**
 * GET /api/auth/me — Returns the data of the currently authenticated user.
 * Requires a valid JWT. Retrieves id, username, email, created_at from the database.
 *
 * @param {import('express').Request}  req  (req.userId injected by authenticate)
 * @param {import('express').Response} res  JSON: { id, username, email, created_at }
 */
app.get('/api/auth/me', authenticate, (req, res) => {
  db.get(
    'SELECT id, username, email, created_at FROM users WHERE id = ?',
    [req.userId],
    (err, row) => {
      if (err) return res.status(500).json({ message: 'Eroare server' });
      if (!row) return res.status(404).json({ message: 'User nu mai există' });
      res.json(row);
    }
  );
});

/**
 * POST /api/screenings — Saves a new screening (complete or draft).
 * Data is stored encrypted (encryptedData = AES-CBC base64 blob).
 * Requires a valid JWT.
 *
 * @param {import('express').Request}  req  Body: { encryptedData, state, avgScore }
 * @param {import('express').Response} res  JSON: { message, id } | { message }
 */
app.post('/api/screenings', authenticate, (req, res) => {
  const { encryptedData, state, avgScore } = req.body;

  if (!encryptedData || !state || avgScore === undefined) {
    return res.status(400).json({ message: 'Date incomplete' });
  }

  db.run(
    'INSERT INTO screenings (user_id, encrypted_data, state, avg_score) VALUES (?, ?, ?, ?)',
    [req.userId, encryptedData, state, avgScore],  
    function(err) {
      if (err) {
        console.error('Eroare salvare screening:', err);
        return res.status(500).json({ message: 'Eroare la salvare' });
      }
      res.status(201).json({ message: 'Screening salvat', id: this.lastID });
    }
  );
});

/**
 * GET /api/screenings — Returns all screenings of the authenticated user,
 * ordered descending by creation date. Requires a valid JWT.
 *
 * @param {import('express').Request}  req  (req.userId injected by authenticate)
 * @param {import('express').Response} res  JSON: Array<screening>
 */
app.get('/api/screenings', authenticate, (req, res) => {
  db.all(
    'SELECT * FROM screenings WHERE user_id = ? ORDER BY created_at DESC',
    [req.userId],
    (err, rows) => {
      if (err) {
        console.error('Eroare obținere screening-uri:', err);
        return res.status(500).json({ message: 'Eroare server' });
      }
      res.json(rows);
    }
  );
});

/**
 * GET /api/screenings/:screeningId — Returns a specific screening
 * of the authenticated user. Returns HTTP 404 if it does not exist or
 * does not belong to the current user. Requires a valid JWT.
 *
 * @param {import('express').Request}  req  Params: { screeningId }
 * @param {import('express').Response} res  JSON: screening | { message }
 */
app.get('/api/screenings/:screeningId', authenticate, (req, res) => {
  const { screeningId } = req.params;
  db.get(
    'SELECT * FROM screenings WHERE id = ? AND user_id = ?',
    [screeningId, req.userId],   
    (err, row) => {
      if (err)  return res.status(500).json({ message: 'Eroare server' });
      if (!row) return res.status(404).json({ message: 'Screening nu a fost găsit' });
      res.json(row);
    }
  );
});

/**
 * DELETE /api/screenings/:id — Deletes a screening of the authenticated user.
 * The WHERE clause includes user_id to prevent deleting another user's data.
 * Returns HTTP 404 if it does not exist or does not belong to the user.
 * Requires a valid JWT.
 *
 * @param {import('express').Request}  req  Params: { id }
 * @param {import('express').Response} res  JSON: { message }
 */
app.delete('/api/screenings/:id', authenticate, (req, res) => {
  const { id } = req.params;
  db.run(
    'DELETE FROM screenings WHERE id = ? AND user_id = ?',
    [id, req.userId], 
    function(err) {
      if (err) return res.status(500).json({ message: 'Eroare la ștergere' });
      if (this.changes === 0) {
        return res.status(404).json({ message: 'Screening inexistent sau nu îți aparține' });
      }
      res.json({ message: 'Screening șters' });
    }
  );
});

/**
 * GET /api/reminders — Returns all reminders of the authenticated user,
 * ordered by time (HH:MM). Requires a valid JWT.
 *
 * @param {import('express').Request}  req  (req.userId injected by authenticate)
 * @param {import('express').Response} res  JSON: Array<reminder>
 */
app.get('/api/reminders', authenticate, (req, res) => {
  db.all(
    'SELECT * FROM reminders WHERE user_id = ? ORDER BY time',
    [req.userId],
    (err, rows) => {
      if (err) return res.status(500).json({ message: 'Eroare server' });
      res.json(rows);
    }
  );
});

/**
 * POST /api/reminders — Creates a new reminder for the current user.
 * selectedDays is serialized as a JSON string if it is an array. Requires a valid JWT.
 *
 * @param {import('express').Request}  req  Body: { time, message, enabled?, repeatType?, selectedDays? }
 * @param {import('express').Response} res  JSON: { message, id } | { message }
 */
app.post('/api/reminders', authenticate, (req, res) => {
  const { time, message, enabled, repeatType, selectedDays } = req.body;
  if (!time || !message) {
    return res.status(400).json({ message: 'Date incomplete' });
  }

  const daysJson = selectedDays
    ? (typeof selectedDays === 'string' ? selectedDays : JSON.stringify(selectedDays))
    : '[0,1,2,3,4,5,6]';

  db.run(
    'INSERT INTO reminders (user_id, time, message, enabled, repeat_type, selected_days) VALUES (?, ?, ?, ?, ?, ?)',
    [req.userId, time, message, enabled !== undefined ? (enabled ? 1 : 0) : 1, repeatType || 'daily', daysJson],
    function(err) {
      if (err) {
        console.error('Eroare salvare memento:', err);
        return res.status(500).json({ message: 'Eroare la salvare' });
      }
      res.status(201).json({ message: 'Memento salvat', id: this.lastID });
    }
  );
});

/**
 * PATCH /api/reminders/:id — Partially updates a reminder of the user.
 * Verifies that the reminder belongs to the current user before updating.
 * Updates only the transmitted fields (time, message, enabled, repeatType,
 * selectedDays). Requires a valid JWT.
 *
 * @param {import('express').Request}  req  Params: { id }; Body: optional fields
 * @param {import('express').Response} res  JSON: { message }
 */
app.patch('/api/reminders/:id', authenticate, (req, res) => {
  const { id } = req.params;
  const { time, message, enabled, repeatType, selectedDays } = req.body;

  db.get(
    'SELECT user_id FROM reminders WHERE id = ?',
    [id],
    (err, row) => {
      if (err)  return res.status(500).json({ message: 'Eroare server' });
      if (!row) return res.status(404).json({ message: 'Memento inexistent' });
      if (row.user_id !== req.userId) {
        return res.status(403).json({ message: 'Nu îți aparține acest memento' });
      }

      const updates = [];
      const values  = [];

      if (time     !== undefined) { updates.push('time = ?');        values.push(time); }
      if (message  !== undefined) { updates.push('message = ?');     values.push(message); }
      if (enabled  !== undefined) { updates.push('enabled = ?');     values.push(enabled ? 1 : 0); }
      if (repeatType !== undefined) { updates.push('repeat_type = ?'); values.push(repeatType); }
      if (selectedDays !== undefined) {
        updates.push('selected_days = ?');
        values.push(typeof selectedDays === 'string' ? selectedDays : JSON.stringify(selectedDays));
      }

      if (updates.length === 0) {
        return res.status(400).json({ message: 'Nicio modificare' });
      }

      values.push(id, req.userId);

      db.run(
        `UPDATE reminders SET ${updates.join(', ')} WHERE id = ? AND user_id = ?`,
        values,
        function(err) {
          if (err) return res.status(500).json({ message: 'Eroare la actualizare' });
          if (this.changes === 0) return res.status(404).json({ message: 'Memento nu a fost găsit' });
          res.json({ message: 'Memento actualizat' });
        }
      );
    }
  );
});

/**
 * DELETE /api/reminders/:id — Deletes a reminder of the current user.
 * The WHERE clause includes user_id for security. Requires a valid JWT.
 *
 * @param {import('express').Request}  req  Params: { id }
 * @param {import('express').Response} res  JSON: { message }
 */
app.delete('/api/reminders/:id', authenticate, (req, res) => {
  const { id } = req.params;
  db.run(
    'DELETE FROM reminders WHERE id = ? AND user_id = ?',
    [id, req.userId],
    function(err) {
      if (err) return res.status(500).json({ message: 'Eroare la ștergere' });
      if (this.changes === 0) {
        return res.status(404).json({ message: 'Memento inexistent sau nu îți aparține' });
      }
      res.json({ message: 'Memento șters' });
    }
  );
});

/**
 * GET /api/stats — Returns aggregated statistics for the current user:
 * total number of screenings, state and date of the last screening, overall
 * average score, and number of active reminders. Requires a valid JWT.
 *
 * @param {import('express').Request}  req  (req.userId injected by authenticate)
 * @param {import('express').Response} res  JSON: { totalScreenings, lastState,
 *   lastScreeningDate, overallAvgScore, activeReminders }
 */
app.get('/api/stats', authenticate, (req, res) => {
  const stats = {};
  const uid   = req.userId;

  db.get('SELECT COUNT(*) as total FROM screenings WHERE user_id = ?', [uid], (err, row) => {
    if (err) return res.status(500).json({ message: 'Eroare server' });
    stats.totalScreenings = row.total;

    db.get(
      'SELECT state, created_at FROM screenings WHERE user_id = ? ORDER BY created_at DESC LIMIT 1',
      [uid],
      (err, row) => {
        if (err) return res.status(500).json({ message: 'Eroare server' });
        stats.lastState         = row ? row.state      : null;
        stats.lastScreeningDate = row ? row.created_at : null;

        db.get('SELECT AVG(avg_score) as avgScore FROM screenings WHERE user_id = ?', [uid], (err, row) => {
          if (err) return res.status(500).json({ message: 'Eroare server' });
          stats.overallAvgScore = row.avgScore ? row.avgScore.toFixed(2) : null;

          db.get('SELECT COUNT(*) as total FROM reminders WHERE user_id = ? AND enabled = 1', [uid], (err, row) => {
            if (err) return res.status(500).json({ message: 'Eroare server' });
            stats.activeReminders = row.total;
            res.json(stats);
          });
        });
      }
    );
  });
});

const firedThisMinute = new Set();

/**
 * Checks active reminders in the database that match the current minute
 * and day of the week. For each reminder found, sends a vocal command
 * ('say:<message>') to the physical robot via ROBOT_URL. Uses a Set
 * (firedThisMinute) to prevent duplicate sending within the same minute.
 * Called periodically every 30 seconds.
 *
 * @returns {void}
 */
function checkReminders() {
  const now         = new Date();
  const currentTime = `${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`;
  const currentDay  = now.getDay();
  const minuteKey   = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${currentTime}`;

  db.all(
    'SELECT r.*, u.username FROM reminders r JOIN users u ON r.user_id = u.id WHERE r.enabled = 1 AND r.time = ?',
    [currentTime],
    async (err, rows) => {
      if (err) { console.error('Eroare verificare mementouri:', err); return; }

      for (const reminder of rows) {
        let selectedDays;
        try { selectedDays = JSON.parse(reminder.selected_days || '[0,1,2,3,4,5,6]'); }
        catch { selectedDays = [0,1,2,3,4,5,6]; }

        if (!selectedDays.includes(currentDay)) continue;

        const fireKey = `${minuteKey}-${reminder.id}`;
        if (firedThisMinute.has(fireKey)) continue;
        firedThisMinute.add(fireKey);
        setTimeout(() => firedThisMinute.delete(fireKey), 90000);

        const message = `${reminder.username}, ${reminder.message}`;
        console.log(`Memento [${reminder.repeat_type}] -> ${reminder.username}: ${reminder.message}`);

        try {
          const fetch = (await import('node-fetch')).default;
          const robotUrl = process.env.ROBOT_URL;
          await fetch(robotUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ command: `say:${message}` })
          });
          console.log(`Trimis catre robot: say:${message}`);
        } catch (error) {
          console.error('Eroare trimitere comandă robot:', error.message);
        }
      }
    }
  );
}

setInterval(checkReminders, 30000);
setTimeout(checkReminders, 2000);


app.listen(PORT, () => {
  console.log(`Server pornit pe http://localhost:${PORT}`);
  console.log('  POST   /api/auth/register');
  console.log('  POST   /api/auth/login ');
  console.log('  GET    /api/auth/me ');
  console.log('  POST   /api/screenings');
  console.log('  GET    /api/screenings');
  console.log('  DELETE /api/screenings/:id');
  console.log('  GET    /api/reminders');
  console.log('  POST   /api/reminders');
  console.log('  PATCH  /api/reminders/:id');
  console.log('  DELETE /api/reminders/:id');
  console.log('  GET    /api/stats ');
  console.log('');
});

process.on('SIGINT', () => {
  db.close((err) => {
    if (err) console.error('Eroare la închiderea bazei de date:', err);
    else     console.log('Baza de date închisă');
    process.exit(0);
  });
});