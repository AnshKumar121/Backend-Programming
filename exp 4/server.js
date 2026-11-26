const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const customerUpdateTracker = require('./customerUpdateTracker');

const app = express();
const PORT = process.env.PORT || 3002;

function findDataFile() {
  const candidates = [
    path.join(__dirname, '..', 'exp 2', 'data', 'library-customers.json'),
    path.join(__dirname, '..', 'ex 2', 'data', 'library-customers.json')
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return candidates[0];
}
const DATA_FILE = findDataFile();
const ALTER_FILE = path.join(__dirname, 'data', 'alter.json');
const ADMIN_DIR = path.join(__dirname, 'admin');
const ADMIN_USERNAME = (process.env.ADMIN_USERNAME || '').trim().toLowerCase();
const ADMIN_PASSWORD_HASH = process.env.ADMIN_PASSWORD_HASH || '';
const ADMIN_SESSION_COOKIE = 'bep_admin_session';
const ADMIN_SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const ADMIN_CONFIG_FILE = path.join(__dirname, 'admin-config.json');

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHash] = parts;
  if (!salt || !expectedHash) return false;
  try {
    const actualHash = crypto.scryptSync(password, salt, 64).toString('hex');
    const expectedBuf = Buffer.from(expectedHash, 'hex');
    const actualBuf = Buffer.from(actualHash, 'hex');
    return expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);
  } catch (e) {
    return false;
  }
}

function readAdminConfig() {
  let config = null;
  if (fs.existsSync(ADMIN_CONFIG_FILE)) {
    try {
      config = JSON.parse(fs.readFileSync(ADMIN_CONFIG_FILE, 'utf8'));
    } catch (err) {
      console.error('Error reading admin-config.json:', err.message);
    }
  }

  let needsSave = false;
  if (!config || typeof config !== 'object') {
    config = { admins: [], updatedAt: new Date().toISOString() };
    needsSave = true;
  }

  if (!Array.isArray(config.admins)) {
    config.admins = [];
    needsSave = true;
  }

  // Safe migration of existing format or plaintext adminPasswords
  if (config.adminPasswords && typeof config.adminPasswords === 'object') {
    const defaultPasswords = {
      'CUST-1001': 'ankit',
      'CUST-1005': 'ankitraj@7079'
    };
    const merged = { ...defaultPasswords, ...config.adminPasswords };
    Object.entries(merged).forEach(([custId, plainPass]) => {
      const existing = config.admins.find(a => (a.customerId || '').toLowerCase() === custId.toLowerCase());
      if (!existing && plainPass) {
        const num = custId.replace(/\D/g, '') || String(config.admins.length + 1).padStart(3, '0');
        config.admins.push({
          adminId: `ADM-${String(config.admins.length + 1).padStart(3, '0')}`,
          username: `admin${num}`,
          customerId: custId,
          role: 'ADMIN',
          active: true,
          passwordHash: hashPassword(plainPass),
          createdAt: config.updatedAt || new Date().toISOString(),
          updatedAt: new Date().toISOString()
        });
        needsSave = true;
      }
    });
    delete config.adminPasswords;
    delete config.adminPassword;
    needsSave = true;
  }

  // Ensure default admins if admins array is empty
  if (config.admins.length === 0) {
    config.admins.push(
      {
        adminId: 'ADM-001',
        username: 'admin1001',
        customerId: 'CUST-1001',
        role: 'ADMIN',
        active: true,
        passwordHash: hashPassword('ankit'),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      },
      {
        adminId: 'ADM-002',
        username: 'admin1005',
        customerId: 'CUST-1005',
        role: 'ADMIN',
        active: true,
        passwordHash: hashPassword('ankitraj@7079'),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      }
    );
    needsSave = true;
  }

  if (needsSave) {
    writeAdminConfig(config);
  }

  return config;
}

function writeAdminConfig(data) {
  try {
    const dir = path.dirname(ADMIN_CONFIG_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    data.updatedAt = new Date().toISOString();
    const tempFile = `${ADMIN_CONFIG_FILE}.tmp-${Date.now()}`;
    fs.writeFileSync(tempFile, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tempFile, ADMIN_CONFIG_FILE);
    return true;
  } catch (err) {
    console.error('Error writing admin-config.json:', err.message);
    return false;
  }
}

function getNextAdminId(admins = []) {
  let maxNum = 0;
  admins.forEach(a => {
    const m = String(a.adminId || '').match(/(\d+)$/);
    if (m) {
      const n = parseInt(m[1], 10);
      if (!isNaN(n) && n > maxNum) maxNum = n;
    }
  });
  let next = maxNum + 1;
  let candidate = `ADM-${String(next).padStart(3, '0')}`;
  while (admins.some(a => (a.adminId || '').toLowerCase() === candidate.toLowerCase())) {
    next++;
    candidate = `ADM-${String(next).padStart(3, '0')}`;
  }
  return candidate;
}

function invalidateAdminSessions(adminId = null, customerId = null) {
  for (const [token, session] of adminSessions.entries()) {
    if (adminId && session.adminId === adminId) {
      adminSessions.delete(token);
    } else if (customerId && session.customerId && session.customerId.toLowerCase() === customerId.toLowerCase()) {
      adminSessions.delete(token);
    }
  }
}

function onCustomerDeleted(customerId) {
  if (!customerId) return;
  const normId = String(customerId).trim().toLowerCase();
  const config = readAdminConfig();
  let modified = false;
  config.admins.forEach(admin => {
    if (admin.customerId && admin.customerId.toLowerCase() === normId) {
      admin.active = false;
      admin.revoked = true;
      admin.dissociatedFromCustomerId = admin.customerId;
      admin.customerId = null; // Dissociate: reused Customer IDs never inherit previous admin privileges
      admin.updatedAt = new Date().toISOString();
      invalidateAdminSessions(admin.adminId, normId);
      recordAuditLog('ADMIN_REVOKED_CUSTOMER_DELETED', {
        adminId: admin.adminId,
        customerId: normId,
        username: admin.username
      });
      modified = true;
    }
  });
  if (modified) {
    writeAdminConfig(config);
  }
}

function recordAuditLog(action, details = {}) {
  try {
    const alter = readAlterData();
    alter.activityLog = alter.activityLog || [];
    alter.activityLog.push({
      timestamp: new Date().toISOString(),
      action,
      ...details
    });
    if (alter.activityLog.length > 500) {
      alter.activityLog = alter.activityLog.slice(-500);
    }
    writeAlterData(alter);
  } catch (e) {
    console.error('Failed to write audit log:', e.message);
  }
}

function recordCustomerUpdate(customerId, action, customerData = {}, details = {}) {
  try {
    const alter = readAlterData();
    const cleanId = String(customerId || '').trim();
    const customerCustomFields = customerData.customFields ||
      (cleanId && alter.customValues && alter.customValues[cleanId]);

    // When a customer or their data is deleted, clean up custom values only
    if (action === 'CUSTOMER_DELETED' || action === 'ADMIN_RECORD_DELETE') {
      if (cleanId && alter.customValues && alter.customValues[cleanId]) {
        delete alter.customValues[cleanId];
      }
    }

    // Sync custom field values into alter.customValues if provided
    if (customerData.customFields && typeof customerData.customFields === 'object') {
      alter.customValues = alter.customValues || {};
      alter.customValues[cleanId] = { ...(alter.customValues[cleanId] || {}), ...customerData.customFields };
    }

    // Build a snapshot of the customer data for the activity log
    const dataSnapshot = customerData && typeof customerData === 'object' ? {
      ...(customerData.name ? { name: customerData.name } : {}),
      ...(customerData.email ? { email: customerData.email } : {}),
      ...(customerData.phone || customerData.phoneNumber ? { phone: customerData.phone || customerData.phoneNumber } : {}),
      ...(customerData.roomWidth !== undefined ? { roomWidth: customerData.roomWidth } : {}),
      ...(customerData.roomHeight !== undefined ? { roomHeight: customerData.roomHeight } : {}),
      ...(customerData.roomDepth !== undefined ? { roomDepth: customerData.roomDepth } : {}),
      ...(customerData.cupboards !== undefined ? { cupboards: customerData.cupboards } : {}),
      ...(customerData.shelves !== undefined ? { shelves: customerData.shelves } : {}),
      ...(customerData.doorStyle ? { doorStyle: customerData.doorStyle } : {}),
      ...(customerData.doorsOpen !== undefined ? { doorsOpen: customerData.doorsOpen } : {}),
      ...(customerCustomFields ? { customFields: customerCustomFields } : {})
    } : undefined;

    const now = new Date();
    alter.activityLog = alter.activityLog || [];
    alter.activityLog.push({
      timestamp: now.toISOString(),
      exactTimestamp: now.toISOString(),
      date: now.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }),
      action,
      customerId: cleanId || null,
      customerName: customerData.name || customerData.customerName || (details && details.customerName) || undefined,
      sessionDurationSeconds: details && details.sessionDurationSeconds !== undefined ? details.sessionDurationSeconds : undefined,
      ...(typeof details === 'string' ? { details } : details),
      ...(dataSnapshot && Object.keys(dataSnapshot).length > 0 ? { data: dataSnapshot } : {})
    });
    if (alter.activityLog.length > 500) {
      alter.activityLog = alter.activityLog.slice(-500);
    }
    writeAlterData(alter);
  } catch (e) {
    console.error('Failed to record customer update in alter.json:', e.message);
  }
}

const adminSessions = new Map();
const loginAttempts = new Map();
const COUNTRY_CALLING_CODES = {
  IN: '+91',
  US: '+1',
  GB: '+44',
  AE: '+971',
  CA: '+1',
  AU: '+61'
};

// Phone validation module
let PhoneValidation = null;
try {
  PhoneValidation = require('./phoneValidation.js');
} catch (e) {
  PhoneValidation = null;
}

// Middleware
app.use(cors());
app.use(express.json({ limit: '10mb' }));

function parseCookies(header = '') {
  return Object.fromEntries(header.split(';').map(part => {
    const separator = part.indexOf('=');
    if (separator < 0) return ['', ''];
    const key = part.slice(0, separator).trim();
    try {
      return [key, decodeURIComponent(part.slice(separator + 1).trim())];
    } catch (error) {
      return [key, ''];
    }
  }).filter(([key]) => key));
}

function getAdminSession(req) {
  const token = parseCookies(req.headers.cookie)[ADMIN_SESSION_COOKIE];
  const session = token && adminSessions.get(token);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    adminSessions.delete(token);
    return null;
  }

  // Verify that the underlying admin account still exists and is ACTIVE
  const config = readAdminConfig();
  const admin = config.admins.find(a => a.adminId === session.adminId);
  if (!admin || admin.active !== true) {
    adminSessions.delete(token);
    return null;
  }

  // If tied to a customer ID, verify that customer still exists in library-customers.json
  if (admin.customerId) {
    try {
      const customers = readCustomers();
      const customerExists = customers.some(c => String(c.customerId || '').toLowerCase() === admin.customerId.toLowerCase());
      if (!customerExists) {
        // Customer was deleted! Revoke admin account and session immediately
        admin.active = false;
        admin.updatedAt = new Date().toISOString();
        writeAdminConfig(config);
        adminSessions.delete(token);
        recordAuditLog('ADMIN_DISABLED_CUSTOMER_MISSING', { adminId: admin.adminId, customerId: admin.customerId });
        return null;
      }
    } catch (_) {}
  }

  return { token, session, admin };
}

function requireAdmin(req, res, next) {
  const authenticated = getAdminSession(req);
  if (!authenticated || authenticated.session.role !== 'ADMIN') {
    return res.status(401).json({ success: false, message: 'Admin authentication required or session revoked.' });
  }
  req.admin = {
    adminId: authenticated.admin.adminId,
    username: authenticated.admin.username,
    customerId: authenticated.admin.customerId || null,
    role: authenticated.admin.role
  };
  next();
}

/**
 * requireLogin — allows any authenticated user (any valid session, any role).
 * Less strict than requireAdmin. Used for endpoints that should be visible to
 * all logged-in users (admin or regular), but NOT to unauthenticated visitors.
 */
function requireLogin(req, res, next) {
  const authenticated = getAdminSession(req);
  if (!authenticated) {
    return res.status(401).json({
      success: false,
      message: 'You must be logged in to view this information. Please log in at /admin/login.',
      loginRequired: true
    });
  }
  req.admin = {
    adminId: authenticated.admin.adminId,
    username: authenticated.admin.username,
    customerId: authenticated.admin.customerId || null,
    role: authenticated.admin.role
  };
  next();
}

// Customer Update Tracker API — public read-only endpoints (no login required for college demonstration)
app.use(customerUpdateTracker.router);

function verifyAdminPassword(password) {
  const [scheme, salt, expectedHash] = ADMIN_PASSWORD_HASH.split(':');
  if (scheme !== 'scrypt' || !salt || !expectedHash || !/^[a-f0-9]{128}$/i.test(expectedHash)) return false;
  const actualHash = crypto.scryptSync(password, salt, 64);
  const expectedBuffer = Buffer.from(expectedHash, 'hex');
  return expectedBuffer.length === actualHash.length && crypto.timingSafeEqual(actualHash, expectedBuffer);
}

function createAdminSession(req, res, admin) {
  const token = crypto.randomBytes(32).toString('hex');
  adminSessions.set(token, {
    adminId: admin.adminId,
    username: admin.username,
    customerId: admin.customerId || null,
    role: admin.role || 'ADMIN',
    expiresAt: Date.now() + ADMIN_SESSION_TTL_MS
  });
  res.cookie(ADMIN_SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: ADMIN_SESSION_TTL_MS
  });
}

function normalizeCustomerLoginId(value) {
  if (typeof value !== 'string') return { valid: false, customerId: '' };
  const trimmed = value.trim();
  if (!trimmed) return { valid: false, customerId: '' };

  const maybePrefixed = trimmed.toUpperCase().startsWith('CUST-') ? trimmed : `CUST-${trimmed}`;
  const numericPart = maybePrefixed.replace(/^CUST-/i, '').trim();
  if (!/^\d+$/.test(numericPart)) return { valid: false, customerId: '' };

  return { valid: true, customerId: `CUST-${numericPart}` };
}

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});
app.get('/designer', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get('/designer/:customerId', (req, res) => {
  const customerId = req.params.customerId;
  res.redirect(`/designer?adminEdit=${encodeURIComponent(customerId)}`);
});
app.get('/admin/login', (req, res) => {
  const authenticated = getAdminSession(req);
  if (authenticated) return res.redirect('/admin/dashboard');
  res.sendFile(path.join(ADMIN_DIR, 'login.html'));
});
app.get('/admin/dashboard', (req, res, next) => {
  const authenticated = getAdminSession(req);
  if (!authenticated) return res.redirect('/admin/login');
  res.sendFile(path.join(ADMIN_DIR, 'dashboard.html'));
});
app.use('/admin/assets', express.static(path.join(ADMIN_DIR, 'assets')));
app.use('/admin', (req, res) => res.sendStatus(404));

// Serve static files (index.html, style.css, app.jsx, app.html, etc.)
app.use(express.static(__dirname));

// /app  →  React update-tracker page (app.html + app.jsx via Babel Standalone)
app.get('/app', (req, res) => res.sendFile(path.join(__dirname, 'app.html')));
// /app.jsx  →  raw JSX source (served by express.static above, but explicit for clarity)
app.get('/app.jsx', (req, res) => res.sendFile(path.join(__dirname, 'app.jsx')));

function findExp2Dir() {
  const candidates = [
    path.join(__dirname, '..', 'exp 2'),
    path.join(__dirname, '..', 'ex 2')
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return candidates[0];
}
const EXP2_DIR = findExp2Dir();
app.use('/ex2', express.static(EXP2_DIR));
app.use('/exp2', express.static(EXP2_DIR));

// ──────────────────────────────────────────────
// Startup: Ensure required files exist (NO SILENT CREATION of empty customer DB)
// ──────────────────────────────────────────────
function ensureDataFiles() {
  // Check main customer data file in EXP 2 (MUST NOT create empty array [] automatically)
  if (!fs.existsSync(DATA_FILE)) {
    console.error(`[ERROR] Main customer data file is MISSING at: ${DATA_FILE}`);
    console.error('[ERROR] Automatic creation of empty array [] is disabled to prevent customer data loss.');
    console.error('[ERROR] Please ensure library-customers.json exists in EXP 2/data/.');
  } else {
    console.log(`[INIT] Connected to main customer database: ${DATA_FILE}`);
  }

  // Ensure EXP 3 alter.json exists for custom fields
  const alterDir = path.dirname(ALTER_FILE);
  if (!fs.existsSync(alterDir)) {
    fs.mkdirSync(alterDir, { recursive: true });
  }
  if (!fs.existsSync(ALTER_FILE)) {
    const defaultAlter = {
      fields: [],
      customValues: {},
      activityLog: [{ timestamp: new Date().toISOString(), action: 'INIT', details: 'Initialized alter.json' }]
    };
    fs.writeFileSync(ALTER_FILE, JSON.stringify(defaultAlter, null, 2), 'utf-8');
    console.log('[INIT] alter.json initialized for EXP 3 custom fields.');
  }

  // Ensure admin-config.json exists with the new separated admin architecture
  readAdminConfig();
  console.log('[INIT] admin-config.json verified.');

  // Initialize customer update tracker.
  // ROOT count.json is the single source of truth (college BP report format).
  // data/count.json is kept as a mirrored backup copy only.
  const COUNT_FILE = path.join(__dirname, 'count.json');
  customerUpdateTracker.initFromAlterFile(ALTER_FILE, COUNT_FILE);
  console.log('[INIT] customerUpdateTracker baseline loaded (count.json or alter.json).');
}

// Run startup checks before handling any requests
ensureDataFiles();

// ──────────────────────────────────────────────
// Helper: Read & Write customer data from main EXP 2 source
// ──────────────────────────────────────────────
function readCustomers() {
  if (!fs.existsSync(DATA_FILE)) {
    const err = new Error(`Customer data file is missing at: ${DATA_FILE}. It must not be silently created with empty array [].`);
    err.code = 'DATA_FILE_MISSING';
    err.filePath = DATA_FILE;
    throw err;
  }

  let raw = '';
  try {
    raw = fs.readFileSync(DATA_FILE, 'utf-8').trim();
  } catch (err) {
    const readErr = new Error(`Could not read customer data file at ${DATA_FILE}: ${err.message}`);
    readErr.code = 'DATA_FILE_READ_ERROR';
    readErr.filePath = DATA_FILE;
    throw readErr;
  }

  if (!raw) {
    const err = new Error(`Customer data file at ${DATA_FILE} is empty.`);
    err.code = 'DATA_FILE_EMPTY';
    err.filePath = DATA_FILE;
    throw err;
  }

  let customers;
  try {
    customers = JSON.parse(raw);
  } catch (err) {
    const corruptErr = new Error(`Customer data file at ${DATA_FILE} contains invalid JSON: ${err.message}`);
    corruptErr.code = 'DATA_FILE_CORRUPT';
    corruptErr.filePath = DATA_FILE;
    try {
      fs.writeFileSync(`${DATA_FILE}.corrupt-${Date.now()}.bak`, raw, 'utf-8');
    } catch (_) {}
    throw corruptErr;
  }

  if (!Array.isArray(customers)) {
    const formatErr = new Error(`Customer data file root at ${DATA_FILE} is not a JSON array.`);
    formatErr.code = 'DATA_FILE_INVALID_FORMAT';
    formatErr.filePath = DATA_FILE;
    throw formatErr;
  }

  return customers;
}

function writeCustomers(data) {
  try {
    const dir = path.dirname(DATA_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tempFile = `${DATA_FILE}.tmp-${Date.now()}`;
    fs.writeFileSync(tempFile, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tempFile, DATA_FILE);

    // Keep user.json (Experiment 2 report requirement) in sync with customer data
    try {
      const userFile = path.join(dir, 'user.json');
      const tempUserFile = `${userFile}.tmp-${Date.now()}`;
      fs.writeFileSync(tempUserFile, JSON.stringify(data, null, 2), 'utf-8');
      fs.renameSync(tempUserFile, userFile);
    } catch (uErr) {}

    return true;
  } catch (err) {
    console.error('Error writing customers file:', err.message);
    return false;
  }
}

// ──────────────────────────────────────────────
// Helper: Read & Write EXP 3 specific alter/custom field data
// ──────────────────────────────────────────────
function readAlterData() {
  if (!fs.existsSync(ALTER_FILE)) {
    return { fields: [], customValues: {}, activityLog: [] };
  }
  try {
    const raw = fs.readFileSync(ALTER_FILE, 'utf-8').trim();
    if (!raw) return { fields: [], customValues: {}, activityLog: [] };
    const parsed = JSON.parse(raw);
    // Explicitly omit customerUpdates — customer data belongs in library-customers.json only
    return {
      fields: Array.isArray(parsed.fields) ? parsed.fields : [],
      customValues: (parsed.customValues && typeof parsed.customValues === 'object') ? parsed.customValues : {},
      activityLog: Array.isArray(parsed.activityLog) ? parsed.activityLog : []
    };
  } catch (err) {
    console.error('Error reading alter.json:', err.message);
    return { fields: [], customValues: {}, activityLog: [] };
  }
}

function writeAlterData(data) {
  try {
    const dir = path.dirname(ALTER_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tempFile = `${ALTER_FILE}.tmp-${Date.now()}`;
    const jsonStr = JSON.stringify(data, null, 2);
    fs.writeFileSync(tempFile, jsonStr, 'utf-8');
    fs.renameSync(tempFile, ALTER_FILE);

    // Also sync root exp 4/alter.json for college BP report format compliance
    const rootAlter = path.resolve(__dirname, 'alter.json');
    if (rootAlter !== ALTER_FILE) {
      try {
        fs.writeFileSync(rootAlter, jsonStr, 'utf-8');
      } catch (_) {}
    }
    return true;
  } catch (err) {
    console.error('Error writing alter.json:', err.message);
    return false;
  }
}

function isValidCustomerPhone(value, countryCode, country = '') {
  if (PhoneValidation) {
    const digits = String(value || '').replace(/\D/g, '');
    let iso = country;
    if (!iso && countryCode) {
      const cleanCode = countryCode.startsWith('+') ? countryCode : '+' + countryCode;
      const found = PhoneValidation.COUNTRIES.find(c => c.callingCode === cleanCode);
      if (found) iso = found.iso;
    }
    if (!iso) return false;
    const countryObj = PhoneValidation.getCountryByIso(iso);
    if (!countryObj) return false;
    if (countryCode && countryObj.callingCode !== (countryCode.startsWith('+') ? countryCode : '+' + countryCode)) {
      return false;
    }
    return PhoneValidation.validatePhone(digits, iso);
  }
  return /^[0-9]{10}$/.test(value) && Object.values(COUNTRY_CALLING_CODES).includes(countryCode) &&
    (!country || COUNTRY_CALLING_CODES[country] === countryCode);
}

function isValidCustomerEmail(value) {
  return /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/.test(value);
}

function validateCustomerData(customer) {
  if (typeof customer.name !== 'string' || customer.name.trim().length < 2) return 'Customer name must be at least 2 characters.';
  if (typeof customer.email !== 'string' || !isValidCustomerEmail(customer.email)) return 'Enter a valid email address (example: fgdfs@gmail.com).';
  if (!isValidCustomerPhone(customer.phone, customer.countryCode, customer.country)) {
    return 'Select a country and enter a valid phone number for that country.';
  }
  if (!Number.isFinite(Number(customer.roomWidth)) || Number(customer.roomWidth) < 900) return 'Width must be at least 900 mm.';
  if (!Number.isFinite(Number(customer.roomHeight)) || Number(customer.roomHeight) < 350 || Number(customer.roomHeight) > 3000) return 'Height must be between 350 and 3000 mm.';
  if (!Number.isFinite(Number(customer.roomDepth)) || Number(customer.roomDepth) < 200 || Number(customer.roomDepth) > 1000) return 'Depth must be between 200 and 1000 mm.';
  if (!Number.isInteger(Number(customer.cupboards)) || Number(customer.cupboards) < 1) return 'Cupboards must be at least 1.';
  if (!Number.isInteger(Number(customer.shelves)) || Number(customer.shelves) < 1 || Number(customer.shelves) > 10) return 'Shelves per unit must be between 1 and 10.';
  if (!['open', 'solid', 'sliding', 'toplift'].includes(customer.doorStyle)) return 'Choose a valid door style.';
  if (!customer.doorsOpen || typeof customer.doorsOpen !== 'object' || Array.isArray(customer.doorsOpen)) return 'Door configuration must be an object.';
  return null;
}

function normalizePhoneFields(value, country = '', countryCode = '') {
  const rawPhone = String(value || '').trim();
  let iso = String(country || '').trim();
  let callingCode = String(countryCode || '').trim();
  let countryRecord = iso && PhoneValidation ? PhoneValidation.getCountryByIso(iso) : null;

  if (!countryRecord && callingCode && PhoneValidation) {
    const normalizedCode = callingCode.startsWith('+') ? callingCode : '+' + callingCode;
    countryRecord = normalizedCode === '+1'
      ? PhoneValidation.getCountryByIso('US')
      : PhoneValidation.COUNTRIES.find(item => item.callingCode === normalizedCode);
  }

  if (!countryRecord && rawPhone.startsWith('+') && PhoneValidation) {
    const matches = PhoneValidation.COUNTRIES.slice().sort((a, b) => b.callingCode.length - a.callingCode.length);
    countryRecord = matches.find(item => rawPhone.startsWith(item.callingCode));
    if (countryRecord && countryRecord.callingCode === '+1') countryRecord = PhoneValidation.getCountryByIso('US');
  }

  if (countryRecord) {
    iso = countryRecord.iso;
    callingCode = countryRecord.callingCode;
  }

  let digits = rawPhone.replace(/\D/g, '');
  if (rawPhone.startsWith('+') && callingCode) {
    const normalizedCode = callingCode.startsWith('+') ? callingCode : '+' + callingCode;
    if (rawPhone.startsWith(normalizedCode)) digits = rawPhone.slice(normalizedCode.length).replace(/\D/g, '');
  }

  return {
    country: iso,
    countryCode: callingCode,
    phone: digits,
    phoneNumber: digits,
    fullPhone: callingCode ? `${callingCode} ${digits}`.trim() : digits
  };
}

// ──────────────────────────────────────────────
// REST API Routes for Customer Data
// Helper: Generate next unique customer ID
function getNextCustomerId(customList) {
  const customers = customList || readCustomers();
  const usedNumbers = new Set();
  (customers || []).forEach(c => {
    if (!c || !c.customerId) return;
    const match = String(c.customerId).match(/(\d+)$/);
    if (match) {
      const num = parseInt(match[1], 10);
      if (!isNaN(num) && num >= 1001) {
        usedNumbers.add(num);
      }
    }
  });

  // Start customer numbering from 1001 and always find the lowest unused number
  let candidateNum = 1001;
  while (usedNumbers.has(candidateNum)) {
    candidateNum++;
  }

  let candidate = `CUST-${candidateNum}`;
  while ((customers || []).some(c => c && (
    String(c.customerId || '').toLowerCase() === candidate.toLowerCase() ||
    String(c.customerId || '') === String(candidateNum)
  ))) {
    candidateNum++;
    candidate = `CUST-${candidateNum}`;
  }
  return candidate;
}

function findCustomerIndex(customers, customerId) {
  const normalizedId = String(customerId || '').trim().toLowerCase();
  return customers.findIndex(customer => String(customer.customerId || '').trim().toLowerCase() === normalizedId);
}

function buildAdminRecord(input, existing, customerId) {
  const source = { ...(existing || {}), ...input, customerId };
  const phoneKeys = ['country', 'countryIso', 'countryCode', 'phone', 'phoneNumber', 'fullPhone'];
  const phoneWasEdited = !existing || phoneKeys.some(key =>
    Object.prototype.hasOwnProperty.call(input, key) && input[key] !== existing[key]
  );
  const phoneFields = existing && !phoneWasEdited
    ? Object.fromEntries(['country', 'countryCode', 'phone', 'phoneNumber', 'fullPhone']
      .filter(key => Object.prototype.hasOwnProperty.call(existing, key))
      .map(key => [key, existing[key]]))
    : normalizePhoneFields(
      source.phoneNumber || source.phone || source.fullPhone,
      source.country || source.countryIso || '',
      source.countryCode || ''
    );
  const record = {
    ...source,
    customerId,
    name: typeof source.name === 'string' ? source.name.trim() : source.name,
    ...phoneFields,
    email: typeof source.email === 'string' ? source.email.trim() : source.email,
    roomWidth: Number(source.roomWidth),
    roomHeight: Number(source.roomHeight),
    roomDepth: Number(source.roomDepth),
    cupboards: Number(source.cupboards),
    shelves: Number(source.shelves),
    doorStyle: source.doorStyle || 'solid',
    doorsOpen: source.doorsOpen || {},
    createdAt: existing ? (existing.createdAt || source.createdAt || new Date().toISOString()) : (source.createdAt || new Date().toISOString()),
    updatedAt: new Date().toISOString()
  };
  const validationRecord = existing && !phoneWasEdited
    ? {
      ...record,
      ...normalizePhoneFields(
        source.phoneNumber || source.phone || source.fullPhone,
        source.country || source.countryIso || '',
        source.countryCode || ''
      )
    }
    : record;
  return { record, validationError: validateCustomerData(validationRecord) };
}

app.post('/api/admin/login', (req, res) => {
  const lowerBody = req.body && typeof req.body === 'object' ? req.body : {};
  const ipAddress = req.ip || req.socket.remoteAddress || 'unknown';
  const attempts = loginAttempts.get(ipAddress) || { count: 0, windowStartedAt: Date.now(), lockedUntil: 0 };
  if (attempts.lockedUntil > Date.now()) {
    const remainingSec = Math.ceil((attempts.lockedUntil - Date.now()) / 1000);
    return res.status(429).json({ success: false, message: `Too many login attempts. Try again in ${remainingSec}s.` });
  }

  const rawIdentifier = (lowerBody.customerId || lowerBody.username || lowerBody.customerNumber || '').toString().trim();
  const providedPassword = (lowerBody.password || '').toString();

  if (!rawIdentifier) {
    return res.status(400).json({ success: false, message: 'Please enter your admin username or customer ID.' });
  }
  if (!providedPassword) {
    return res.status(400).json({ success: false, message: 'Admin password is required.' });
  }

  // Normalize: could be '1005', 'CUST-1005', 'ADM-002', or 'admin1005'
  const isDigitsOnly = /^\d+$/.test(rawIdentifier);
  const normalizedCustId = isDigitsOnly ? `CUST-${rawIdentifier}` : rawIdentifier;

  const config = readAdminConfig();
  let admin = config.admins.find(a =>
    a.active === true && (
      (a.username && a.username.toLowerCase() === rawIdentifier.toLowerCase()) ||
      (a.customerId && a.customerId.toLowerCase() === normalizedCustId.toLowerCase()) ||
      (a.adminId && a.adminId.toLowerCase() === rawIdentifier.toLowerCase())
    )
  );

  if (!admin) {
    admin = config.admins.find(a =>
      (a.username && a.username.toLowerCase() === rawIdentifier.toLowerCase()) ||
      (a.customerId && a.customerId.toLowerCase() === normalizedCustId.toLowerCase()) ||
      (a.adminId && a.adminId.toLowerCase() === rawIdentifier.toLowerCase())
    );
  }

  // Fallback check for server-level ADMIN_USERNAME / ADMIN_PASSWORD_HASH env if configured
  if (!admin && ADMIN_USERNAME && ADMIN_PASSWORD_HASH && rawIdentifier.toLowerCase() === ADMIN_USERNAME) {
    if (!verifyAdminPassword(providedPassword)) {
      if (Date.now() - attempts.windowStartedAt > 15 * 60 * 1000) { attempts.count = 0; attempts.windowStartedAt = Date.now(); }
      attempts.count++;
      if (attempts.count >= 5) attempts.lockedUntil = Date.now() + 15 * 60 * 1000;
      loginAttempts.set(ipAddress, attempts);
      return res.status(401).json({ success: false, message: 'Invalid admin username or password.' });
    }
    loginAttempts.delete(ipAddress);
    const envAdmin = { adminId: 'ADM-ENV', username: ADMIN_USERNAME, customerId: null, role: 'ADMIN' };
    createAdminSession(req, res, envAdmin);
    return res.json({ success: true, user: envAdmin });
  }

  if (!admin) {
    if (Date.now() - attempts.windowStartedAt > 15 * 60 * 1000) {
      attempts.count = 0;
      attempts.windowStartedAt = Date.now();
    }
    attempts.count++;
    if (attempts.count >= 5) attempts.lockedUntil = Date.now() + 15 * 60 * 1000;
    loginAttempts.set(ipAddress, attempts);
    return res.status(401).json({ success: false, message: 'Invalid admin credentials or account not authorized.' });
  }

  // Check if admin account is active
  if (admin.active !== true) {
    return res.status(403).json({ success: false, message: 'Access denied. This admin account has been disabled or revoked.' });
  }

  // If linked to a customer, verify that customer still exists in library-customers.json
  if (admin.customerId) {
    const customers = readCustomers();
    const customerObj = customers.find(c => String(c.customerId || '').toLowerCase() === admin.customerId.toLowerCase());
    if (!customerObj) {
      admin.active = false;
      admin.updatedAt = new Date().toISOString();
      writeAdminConfig(config);
      invalidateAdminSessions(admin.adminId, admin.customerId);
      recordAuditLog('ADMIN_REVOKED_CUSTOMER_MISSING', { adminId: admin.adminId, customerId: admin.customerId });
      return res.status(403).json({ success: false, message: 'Access denied. The customer profile linked to this admin no longer exists. Admin access revoked.' });
    }
  }

  // Verify password with secure scrypt hash
  const isValidPass = verifyPassword(providedPassword, admin.passwordHash);
  if (!isValidPass) {
    if (Date.now() - attempts.windowStartedAt > 15 * 60 * 1000) {
      attempts.count = 0;
      attempts.windowStartedAt = Date.now();
    }
    attempts.count++;
    if (attempts.count >= 5) attempts.lockedUntil = Date.now() + 15 * 60 * 1000;
    loginAttempts.set(ipAddress, attempts);
    return res.status(401).json({ success: false, message: 'Incorrect admin password.' });
  }

  loginAttempts.delete(ipAddress);
  createAdminSession(req, res, admin);
  recordAuditLog('ADMIN_LOGIN', { adminId: admin.adminId, username: admin.username, customerId: admin.customerId || null });

  return res.json({
    success: true,
    user: {
      adminId: admin.adminId,
      username: admin.username,
      customerId: admin.customerId || null,
      role: admin.role || 'ADMIN'
    }
  });
});

app.get('/api/admin/session', (req, res) => {
  const authenticated = getAdminSession(req);
  if (!authenticated) {
    return res.status(401).json({ success: false, message: 'Authentication required.' });
  }
  res.json({
    success: true,
    user: {
      adminId: authenticated.admin.adminId,
      username: authenticated.admin.username,
      customerId: authenticated.admin.customerId || null,
      role: authenticated.admin.role || 'USER'
    }
  });
});

app.post('/api/admin/logout', (req, res) => {
  const authenticated = getAdminSession(req);
  if (authenticated) {
    adminSessions.delete(authenticated.token);
    recordAuditLog('ADMIN_LOGOUT', { adminId: authenticated.admin.adminId, username: authenticated.admin.username });
  }
  res.clearCookie(ADMIN_SESSION_COOKIE, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/'
  });
  res.json({ success: true });
});

// GET /api/admin/admins — List all admin accounts (passwords never exposed)
app.get('/api/admin/admins', requireAdmin, (req, res) => {
  const config = readAdminConfig();
  const safeAdmins = config.admins.map(({ passwordHash, ...safe }) => safe);
  res.json({ success: true, data: safeAdmins, admins: safeAdmins });
});

// POST /api/admin/admins — Appoint an existing customer as an administrator
app.post('/api/admin/admins', requireAdmin, (req, res) => {
  const { customerId, username, password } = req.body || {};
  if (!customerId || typeof customerId !== 'string' || !customerId.trim()) {
    return res.status(400).json({ success: false, message: 'Customer ID is required to appoint an admin.' });
  }
  const cleanCustId = customerId.trim();

  const customers = readCustomers();
  const customer = customers.find(c => String(c.customerId || '').toLowerCase() === cleanCustId.toLowerCase());
  if (!customer) {
    return res.status(404).json({ success: false, message: `Customer "${cleanCustId}" not found. Only existing customers can be appointed as admin.` });
  }

  const config = readAdminConfig();
  const existingActive = config.admins.find(a => a.customerId && a.customerId.toLowerCase() === cleanCustId.toLowerCase() && a.active === true);
  if (existingActive) {
    return res.status(409).json({ success: false, message: `Customer "${cleanCustId}" is already an active administrator (${existingActive.adminId} / ${existingActive.username}).` });
  }

  if (!password || typeof password !== 'string' || password.trim().length < 4) {
    return res.status(400).json({ success: false, message: 'Admin password must be at least 4 characters long.' });
  }

  const custNum = cleanCustId.replace(/\D/g, '') || String(config.admins.length + 1).padStart(3, '0');
  const cleanUsername = (username || `admin${custNum}`).toString().trim().toLowerCase();

  if (config.admins.some(a => a.username.toLowerCase() === cleanUsername.toLowerCase() && a.active === true)) {
    return res.status(409).json({ success: false, message: `Admin username "${cleanUsername}" is already taken.` });
  }

  const newAdminId = getNextAdminId(config.admins);
  const newAdmin = {
    adminId: newAdminId,
    username: cleanUsername,
    customerId: customer.customerId,
    role: 'ADMIN',
    active: true,
    passwordHash: hashPassword(password.trim()),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  config.admins.push(newAdmin);
  writeAdminConfig(config);
  recordAuditLog('ADMIN_APPOINTED', {
    adminId: newAdmin.adminId,
    username: newAdmin.username,
    customerId: newAdmin.customerId,
    appointedBy: req.admin.adminId
  });

  const { passwordHash, ...safe } = newAdmin;
  res.status(201).json({ success: true, message: `Customer ${customer.customerId} appointed as administrator (${newAdmin.adminId}).`, data: safe });
});

// PATCH /api/admin/admins/:adminId — Enable or Disable an administrator
app.patch('/api/admin/admins/:adminId', requireAdmin, (req, res) => {
  const { adminId } = req.params;
  const { active } = req.body || {};

  if (typeof active !== 'boolean') {
    return res.status(400).json({ success: false, message: 'Field "active" (boolean) is required.' });
  }

  const config = readAdminConfig();
  const admin = config.admins.find(a => a.adminId.toLowerCase() === adminId.toLowerCase());
  if (!admin) {
    return res.status(404).json({ success: false, message: `Admin account "${adminId}" not found.` });
  }

  // Prevent disabling self if only 1 active admin exists
  if (!active && admin.adminId === req.admin.adminId) {
    const activeCount = config.admins.filter(a => a.active === true).length;
    if (activeCount <= 1) {
      return res.status(400).json({ success: false, message: 'Cannot disable the only active administrator account.' });
    }
  }

  admin.active = active;
  admin.updatedAt = new Date().toISOString();

  if (!active) {
    invalidateAdminSessions(admin.adminId, admin.customerId);
    recordAuditLog('ADMIN_DISABLED', { adminId: admin.adminId, username: admin.username, disabledBy: req.admin.adminId });
  } else {
    recordAuditLog('ADMIN_ENABLED', { adminId: admin.adminId, username: admin.username, enabledBy: req.admin.adminId });
  }

  writeAdminConfig(config);
  const { passwordHash, ...safe } = admin;
  res.json({ success: true, message: `Administrator ${admin.username} is now ${active ? 'ACTIVE' : 'DISABLED'}.`, data: safe });
});

// DELETE /api/admin/admins/:adminId — Revoke / Remove admin access (CUSTOMER IS PRESERVED)
app.delete('/api/admin/admins/:adminId', requireAdmin, (req, res) => {
  const { adminId } = req.params;
  const config = readAdminConfig();
  const index = config.admins.findIndex(a => a.adminId.toLowerCase() === adminId.toLowerCase());
  if (index === -1) {
    return res.status(404).json({ success: false, message: `Admin account "${adminId}" not found.` });
  }

  const admin = config.admins[index];

  // Prevent removing self if only 1 active admin exists
  if (admin.adminId === req.admin.adminId) {
    const activeCount = config.admins.filter(a => a.active === true).length;
    if (activeCount <= 1) {
      return res.status(400).json({ success: false, message: 'Cannot remove the only active administrator account.' });
    }
  }

  invalidateAdminSessions(admin.adminId, admin.customerId);
  admin.active = false;
  admin.revoked = true;
  admin.updatedAt = new Date().toISOString();
  writeAdminConfig(config);

  recordAuditLog('ADMIN_REMOVED', {
    adminId: admin.adminId,
    username: admin.username,
    customerId: admin.customerId,
    removedBy: req.admin.adminId
  });

  res.json({
    success: true,
    message: `Admin access for "${admin.username}" (${admin.adminId}) has been revoked. The customer record (${admin.customerId || 'N/A'}) was NOT deleted and remains intact.`,
    data: { adminId: admin.adminId, username: admin.username, customerId: admin.customerId, active: false }
  });
});

app.post('/api/admin/change-password', requireAdmin, (req, res) => {
  const { currentPassword, newPassword, confirmPassword } = req.body || {};
  const adminId = req.admin.adminId;

  if (!currentPassword || typeof currentPassword !== 'string') {
    return res.status(400).json({ success: false, message: 'Current password is required.' });
  }

  const config = readAdminConfig();
  const admin = config.admins.find(a => a.adminId === adminId);
  if (!admin) {
    return res.status(404).json({ success: false, message: 'Admin account not found.' });
  }

  if (!verifyPassword(currentPassword, admin.passwordHash)) {
    return res.status(400).json({ success: false, message: 'Current password is incorrect.' });
  }

  if (!newPassword || typeof newPassword !== 'string' || newPassword.trim().length < 4) {
    return res.status(400).json({ success: false, message: 'New password must be at least 4 characters long.' });
  }

  if (newPassword !== confirmPassword) {
    return res.status(400).json({ success: false, message: 'New password and confirm password do not match.' });
  }

  if (verifyPassword(newPassword.trim(), admin.passwordHash)) {
    return res.status(400).json({ success: false, message: 'New password must be different from current password.' });
  }

  admin.passwordHash = hashPassword(newPassword.trim());
  admin.updatedAt = new Date().toISOString();
  writeAdminConfig(config);
  recordAuditLog('ADMIN_PASSWORD_CHANGED', { adminId: admin.adminId, username: admin.username });

  return res.json({ success: true, message: `Password for ${admin.username} updated successfully!` });
});

app.get('/api/admin/next-customer-id', requireAdmin, (req, res) => {
  res.json({ success: true, nextId: getNextCustomerId() });
});

app.get('/api/admin/records', requireLogin, (req, res) => {
  const records = readCustomers();
  res.json({ success: true, data: records, count: records.length });
});

app.get('/api/admin/records/:id', requireLogin, (req, res) => {
  const record = readCustomers().find(customer => String(customer.customerId || '').toLowerCase() === req.params.id.toLowerCase());
  if (!record) return res.status(404).json({ success: false, message: `Customer "${req.params.id}" not found.` });
  res.json({ success: true, data: record });
});

app.post('/api/admin/records/validate', requireAdmin, (req, res) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    return res.status(400).json({ success: false, message: 'Record JSON must be an object.' });
  }
  const { record, validationError } = buildAdminRecord(req.body, null, req.body.customerId || 'DRAFT');
  if (validationError) return res.status(400).json({ success: false, message: validationError });
  res.json({ success: true, data: req.body });
});

app.post('/api/admin/records', requireAdmin, (req, res) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    return res.status(400).json({ success: false, message: 'Record JSON must be an object.' });
  }
  const customers = readCustomers();
  const customerId = getNextCustomerId(customers);
  const { record, validationError } = buildAdminRecord(req.body, null, customerId);
  if (validationError) return res.status(400).json({ success: false, message: validationError });
  customers.push(record);
  if (!writeCustomers(customers)) return res.status(500).json({ success: false, message: 'Failed to save customer data.' });
  recordCustomerUpdate(
    record.customerId,
    'ADMIN_RECORD_CREATE',
    record,
    { adminId: req.admin.adminId, details: `Admin created customer ${record.customerId}` }
  );
  res.status(201).json({ success: true, message: 'Customer created successfully.', data: record });
});

app.put('/api/admin/records/:id', requireAdmin, (req, res) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    return res.status(400).json({ success: false, message: 'Record JSON must be an object.' });
  }
  const customers = readCustomers();
  const index = findCustomerIndex(customers, req.params.id);
  if (index < 0) return res.status(404).json({ success: false, message: `Customer "${req.params.id}" not found.` });
  const current = customers[index];
  const { record, validationError } = buildAdminRecord(req.body, current, current.customerId);
  if (validationError) return res.status(400).json({ success: false, message: validationError });
  customers[index] = record;
  if (!writeCustomers(customers)) return res.status(500).json({ success: false, message: 'Failed to update customer data.' });
  recordCustomerUpdate(
    record.customerId,
    'ADMIN_RECORD_UPDATE',
    record,
    { adminId: req.admin.adminId, details: `Admin updated customer ${record.customerId}` }
  );
  const trackResult = customerUpdateTracker.trackUpdate(record.customerId, record, { source: `admin:${req.admin.adminId}` });
  res.json({
    success: true,
    message: customerUpdateTracker.THANK_YOU_MESSAGE,
    updateCount: trackResult.updateCount,
    data: record
  });
});

app.patch('/api/admin/records/:id/alter', requireAdmin, (req, res) => {
  const designFields = ['roomWidth', 'roomHeight', 'roomDepth', 'cupboards', 'shelves', 'doorStyle', 'doorsOpen'];
  const changes = req.body && req.body.design ? req.body.design : req.body;
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) {
    return res.status(400).json({ success: false, message: 'Design changes must be a JSON object.' });
  }
  const designChanges = Object.fromEntries(Object.entries(changes).filter(([key]) => designFields.includes(key)));
  if (Object.keys(designChanges).length === 0) {
    return res.status(400).json({ success: false, message: 'No supported cupboard configuration fields were provided.' });
  }
  const customers = readCustomers();
  const index = findCustomerIndex(customers, req.params.id);
  if (index < 0) return res.status(404).json({ success: false, message: `Customer "${req.params.id}" not found.` });
  const current = customers[index];
  const { record, validationError } = buildAdminRecord(designChanges, current, current.customerId);
  if (validationError) return res.status(400).json({ success: false, message: validationError });
  customers[index] = record;
  if (!writeCustomers(customers)) return res.status(500).json({ success: false, message: 'Failed to alter cupboard configuration.' });
  recordCustomerUpdate(
    record.customerId,
    'ADMIN_RECORD_ALTER',
    record,
    { adminId: req.admin.adminId, details: `Admin altered cupboard configuration for ${record.customerId}`, alteredFields: Object.keys(designChanges) }
  );
  const trackResult = customerUpdateTracker.trackUpdate(record.customerId, record, { source: `admin:${req.admin.adminId}:alter` });
  res.json({
    success: true,
    message: customerUpdateTracker.THANK_YOU_MESSAGE,
    updateCount: trackResult.updateCount,
    data: record
  });
});

app.delete('/api/admin/records/:id', requireAdmin, (req, res) => {
  const customers = readCustomers();
  const index = findCustomerIndex(customers, req.params.id);
  if (index < 0) return res.status(404).json({ success: false, message: `Customer "${req.params.id}" not found.` });
  const [removed] = customers.splice(index, 1);
  if (!writeCustomers(customers)) return res.status(500).json({ success: false, message: 'Failed to delete customer data.' });
  onCustomerDeleted(removed.customerId);
  recordCustomerUpdate(
    removed.customerId,
    'ADMIN_RECORD_DELETE',
    removed,
    { adminId: req.admin.adminId, details: `Admin deleted customer ${removed.customerId}` }
  );
  res.json({ success: true, message: `Customer "${removed.customerId}" deleted.`, data: removed });
});

app.post('/api/admin/records/:id/sync', requireAdmin, (req, res) => {
  res.status(200).type('application/x-ndjson');
  const report = (step, message, extra = {}) => res.write(JSON.stringify({ step, message, ...extra }) + '\n');
  try {
    report('authenticate', 'Admin session verified.');
    const customerId = req.params.id;
    const initialRecords = readCustomers();
    if (!initialRecords.some(customer => String(customer.customerId || '').toLowerCase() === customerId.toLowerCase())) {
      report('customer', `Customer "${customerId}" does not exist.`, { failed: true });
      return res.end();
    }
    report('customer', `Customer ID ${customerId} exists in library-customers.json.`);

    const fetchedRecords = readCustomers();
    const customer = fetchedRecords.find(item => String(item.customerId || '').toLowerCase() === customerId.toLowerCase());
    if (!customer) {
      report('fetch', 'Customer record could not be fetched.', { failed: true });
      return res.end();
    }
    report('fetch', 'Customer and cupboard configuration fetched from library-customers.json.');

    const loadedRecord = JSON.parse(JSON.stringify(customer));
    report('load-json', 'Customer JSON parsed successfully.');
    const validationError = validateCustomerData(loadedRecord);
    if (validationError) {
      report('validate', validationError, { failed: true });
      return res.end();
    }
    report('validate', 'Customer and design data passed validation.');

    const configuration = {
      roomWidth: Number(loadedRecord.roomWidth),
      roomHeight: Number(loadedRecord.roomHeight),
      roomDepth: Number(loadedRecord.roomDepth),
      cupboards: Number(loadedRecord.cupboards),
      shelves: Number(loadedRecord.shelves),
      doorStyle: loadedRecord.doorStyle,
      doorsOpen: loadedRecord.doorsOpen || {}
    };
    report('load-config', 'Cupboard dimensions, shelves, doors, and state loaded.');

    const design = {
      customerId: loadedRecord.customerId,
      cupboardUnits: configuration.cupboards,
      shelfTiers: configuration.cupboards * configuration.shelves,
      doorStyle: configuration.doorStyle,
      openDoorPanels: Object.values(configuration.doorsOpen).filter(Boolean).length,
      dimensions: `${configuration.roomWidth} × ${configuration.roomHeight} × ${configuration.roomDepth} mm`
    };
    report('process', 'Cupboard design summary processed successfully.');
    report('complete', 'Workspace synchronization completed.', { record: loadedRecord, configuration, design, completed: true });
    res.end();
  } catch (error) {
    report('failure', 'Workspace synchronization failed while reading or processing customer data.', { failed: true });
    res.end();
  }
});

// ──────────────────────────────────────────────
// REST API Routes for Customer Data
// ──────────────────────────────────────────────

// GET /api/next-customer-id — Get a newly generated, guaranteed unique customer ID
app.get('/api/next-customer-id', (req, res, next) => {
  try {
    const nextId = getNextCustomerId();
    res.json({ success: true, nextId });
  } catch (err) {
    next(err);
  }
});

// GET /api/customers — Get all customers (combines main customer data + EXP 3 custom fields)
app.get('/api/customers', (req, res, next) => {
  try {
    const customers = readCustomers();
    const alter = readAlterData();
    const combined = customers.map(c => {
      const extra = (c.customerId && alter.customValues && alter.customValues[c.customerId])
        ? alter.customValues[c.customerId]
        : {};
      return { ...c, customFields: extra };
    });
    res.json({ success: true, data: combined, count: combined.length });
  } catch (err) {
    next(err);
  }
});

// GET /api/customers/:id — Get a single customer by customerId
app.get('/api/customers/:id', (req, res, next) => {
  try {
    const customers = readCustomers();
    const customer = customers.find(c => String(c.customerId || '').toLowerCase() === req.params.id.toLowerCase());
    if (!customer) {
      return res.status(404).json({ success: false, message: `Customer "${req.params.id}" not found.` });
    }
    const alter = readAlterData();
    const extra = (alter.customValues && alter.customValues[customer.customerId]) ? alter.customValues[customer.customerId] : {};

    // Record when a customer opens their design on the website
    recordCustomerUpdate(
      customer.customerId,
      'CUSTOMER_OPEN',
      customer,
      { details: `Customer ${customer.customerId} opened configuration on website` }
    );

    res.json({ success: true, data: { ...customer, customFields: extra } });
  } catch (err) {
    next(err);
  }
});

// POST /api/customers — Create a new customer with enforced unique customerId (unless allowUpdate=true)
app.post('/api/customers', (req, res, next) => {
  try {
    const { customerId, name, customerName, country, countryCode, phone, phoneNumber, email, customerEmail, roomWidth, roomHeight, roomDepth, cupboards, shelves, doorStyle, doorsOpen, allowUpdate, customFields } = req.body;

    // Validation
    if (!customerId || typeof customerId !== 'string' || !customerId.trim()) {
      return res.status(400).json({ success: false, message: 'Customer ID is required.' });
    }
    const cleanCustomerId = customerId.trim();
    const cleanName = (name || customerName || '').toString().trim();
    const rawPhone = (phone || phoneNumber || req.body.phone_number || '').toString();
    const rawEmail = (email || customerEmail || req.body.customer_email || '').toString();
    const phoneFields = normalizePhoneFields(rawPhone, country || req.body.countryIso || '', countryCode || '');
    const cleanEmail = rawEmail.trim();

    const customers = readCustomers();
    const existingIndex = customers.findIndex(c => String(c.customerId || '').toLowerCase() === cleanCustomerId.toLowerCase());

    // Customer ID must always be different/unique when creating a new record
    if (existingIndex !== -1 && allowUpdate !== true) {
      const suggestedId = getNextCustomerId(customers);
      return res.status(409).json({
        success: false,
        duplicate: true,
        suggestedId,
        message: `Customer ID "${cleanCustomerId}" already exists! Customer ID must always be different. Try "${suggestedId}".`
      });
    }

    const customerData = {
      ...(existingIndex !== -1 ? customers[existingIndex] : {}),
      customerId: cleanCustomerId,
      name: cleanName,
      ...phoneFields,
      email: cleanEmail,
      roomWidth: Number(roomWidth),
      roomHeight: Number(roomHeight),
      roomDepth: Number(roomDepth),
      cupboards: Number(cupboards),
      shelves: Number(shelves),
      doorStyle: doorStyle || 'solid',
      doorsOpen: doorsOpen || {},
      createdAt: existingIndex !== -1 ? (customers[existingIndex].createdAt || new Date().toISOString()) : new Date().toISOString(),
      ...(existingIndex !== -1 ? { updatedAt: new Date().toISOString() } : {})
    };

    const validationError = validateCustomerData(customerData);
    if (validationError) return res.status(400).json({ success: false, message: validationError });

    if (existingIndex !== -1 && allowUpdate === true) {
      customers[existingIndex] = customerData;
    } else {
      customers.push(customerData);
    }

    // Save custom fields to alter.json if provided
    if (customFields && typeof customFields === 'object') {
      const alter = readAlterData();
      alter.customValues[cleanCustomerId] = { ...(alter.customValues[cleanCustomerId] || {}), ...customFields };
      writeAlterData(alter);
    }

    if (writeCustomers(customers)) {
      recordCustomerUpdate(
        cleanCustomerId,
        existingIndex !== -1 ? 'CUSTOMER_UPDATE' : 'CUSTOMER_CREATE',
        customerData,
        { details: existingIndex !== -1 ? `Customer ${cleanCustomerId} updated data` : `Customer ${cleanCustomerId} created` }
      );
      let updateCount = undefined;
      let message = 'Customer created successfully.';
      if (existingIndex !== -1) {
        const trackResult = customerUpdateTracker.trackUpdate(cleanCustomerId, customerData, { source: 'customer' });
        updateCount = trackResult.updateCount;
        message = customerUpdateTracker.THANK_YOU_MESSAGE;
      }
      res.status(existingIndex !== -1 ? 200 : 201).json({
        success: true,
        message,
        updateCount,
        data: customerData
      });
    } else {
      res.status(500).json({ success: false, message: 'Failed to save customer data.' });
    }
  } catch (err) {
    next(err);
  }
});

// PUT /api/customers/:id — Update an existing customer
app.put('/api/customers/:id', (req, res, next) => {
  try {
    const customers = readCustomers();
    const index = customers.findIndex(c => String(c.customerId || '').toLowerCase() === req.params.id.toLowerCase());

    if (index === -1) {
      return res.status(404).json({ success: false, message: `Customer "${req.params.id}" not found.` });
    }

    const current = customers[index];
    const rawPhone = (req.body.phone || req.body.phoneNumber || req.body.phone_number || current.phoneNumber || current.phone || '').toString();
    const phoneFields = normalizePhoneFields(
      rawPhone,
      req.body.country || req.body.countryIso || current.country || '',
      req.body.countryCode || current.countryCode || ''
    );
    const updated = {
      ...current,
      ...req.body,
      customerId: current.customerId,
      name: (req.body.name || req.body.customerName || current.name || current.customerName || '').toString().trim(),
      ...phoneFields,
      email: (req.body.email || req.body.customerEmail || current.email || current.customerEmail || '').toString().trim(),
      roomWidth: Number(req.body.roomWidth ?? current.roomWidth),
      roomHeight: Number(req.body.roomHeight ?? current.roomHeight),
      roomDepth: Number(req.body.roomDepth ?? current.roomDepth),
      cupboards: Number(req.body.cupboards ?? current.cupboards),
      shelves: Number(req.body.shelves ?? current.shelves),
      doorStyle: req.body.doorStyle || current.doorStyle || 'solid',
      doorsOpen: req.body.doorsOpen ?? current.doorsOpen ?? {},
      updatedAt: new Date().toISOString()
    };
    const validationError = validateCustomerData(updated);
    if (validationError) return res.status(400).json({ success: false, message: validationError });
    customers[index] = updated;

    if (req.body.customFields && typeof req.body.customFields === 'object') {
      const alter = readAlterData();
      alter.customValues[current.customerId] = { ...(alter.customValues[current.customerId] || {}), ...req.body.customFields };
      writeAlterData(alter);
    }

    if (writeCustomers(customers)) {
      recordCustomerUpdate(
        current.customerId,
        'CUSTOMER_UPDATE',
        updated,
        { details: `Customer ${current.customerId} updated data` }
      );
      const trackResult = customerUpdateTracker.trackUpdate(current.customerId, updated, { source: 'customer' });
      res.json({
        success: true,
        message: customerUpdateTracker.THANK_YOU_MESSAGE,
        updateCount: trackResult.updateCount,
        totalUpdates: trackResult.totalUpdates,
        data: updated
      });
    } else {
      res.status(500).json({ success: false, message: 'Failed to update customer data.' });
    }
  } catch (err) {
    next(err);
  }
});

// DELETE /api/customers/:id/design — Clear/delete ONLY the saved design, preserving the customer
app.delete('/api/customers/:id/design', (req, res, next) => {
  try {
    const customers = readCustomers();
    const index = findCustomerIndex(customers, req.params.id);
    if (index === -1) {
      return res.status(404).json({ success: false, message: `Customer "${req.params.id}" not found.` });
    }
    const current = customers[index];
    const updated = {
      ...current,
      roomWidth: 900,
      roomHeight: 350,
      roomDepth: 200,
      cupboards: 1,
      shelves: 1,
      doorStyle: 'solid',
      doorsOpen: {},
      savedDesignDeleted: true,
      updatedAt: new Date().toISOString()
    };
    customers[index] = updated;
    if (writeCustomers(customers)) {
      recordCustomerUpdate(
        current.customerId,
        'CUSTOMER_DESIGN_CLEARED',
        updated,
        { details: `Saved design cleared for customer "${current.customerId}"` }
      );
      res.json({ success: true, message: `Saved design cleared for customer "${current.customerId}". Customer profile preserved.`, data: updated });
    } else {
      res.status(500).json({ success: false, message: 'Failed to update customer data.' });
    }
  } catch (err) {
    next(err);
  }
});

// DELETE /api/customers/:id — Delete a single customer
app.delete('/api/customers/:id', (req, res, next) => {
  try {
    const customers = readCustomers();
    const index = customers.findIndex(c => String(c.customerId || '').toLowerCase() === req.params.id.toLowerCase());

    if (index === -1) {
      return res.status(404).json({ success: false, message: `Customer "${req.params.id}" not found.` });
    }

    const removed = customers.splice(index, 1)[0];
    if (writeCustomers(customers)) {
      onCustomerDeleted(removed.customerId);
      recordCustomerUpdate(
        removed.customerId,
        'CUSTOMER_DELETED',
        removed,
        { details: `Customer "${removed.customerId}" deleted` }
      );
      res.json({ success: true, message: `Customer "${req.params.id}" deleted.`, data: removed });
    } else {
      res.status(500).json({ success: false, message: 'Failed to delete customer data.' });
    }
  } catch (err) {
    next(err);
  }
});

// DELETE /api/customers — Delete ALL customers
app.delete('/api/customers', (req, res, next) => {
  try {
    const customers = readCustomers();
    const count = customers.length;

    if (count === 0) {
      return res.status(400).json({ success: false, message: 'No customer data to delete.' });
    }

    if (writeCustomers([])) {
      customers.forEach(customer => {
        onCustomerDeleted(customer.customerId);
        recordCustomerUpdate(
          customer.customerId,
          'CUSTOMER_DELETED',
          customer,
          { details: `Customer "${customer.customerId}" deleted as part of bulk deletion` }
        );
      });
      recordAuditLog('CUSTOMER_ALL_DELETED', {
        details: `All ${count} customer(s) deleted`,
        count
      });
      res.json({ success: true, message: `All ${count} customer(s) deleted.` });
    } else {
      res.status(500).json({ success: false, message: 'Failed to delete customer data.' });
    }
  } catch (err) {
    next(err);
  }
});

// POST /api/customers/import — Bulk or single import customers from JSON array or object
app.post('/api/customers/import', (req, res, next) => {
  try {
    let importData = null;
    const assignNewIfDuplicate = req.body && (req.body.assignNewIfDuplicate === true || req.body.mode === 'new');
    const allowOverwrite = req.body && req.body.overwrite === true;

    if (Array.isArray(req.body)) {
      importData = req.body;
    } else if (req.body && Array.isArray(req.body.customers)) {
      importData = req.body.customers;
    } else if (req.body && typeof req.body === 'object') {
      const possibleId = req.body.customerId || req.body.customer_id || req.body.id || req.body.CustomerId;
      if (possibleId || req.body.roomWidth || req.body.width || req.body.cupboards) {
        importData = [req.body];
      }
    }

    if (!Array.isArray(importData)) {
      return res.status(400).json({ success: false, message: 'Invalid JSON format. Expected an array of customer objects or customer data object.' });
    }

    const existing = readCustomers();
    const savedRecords = [];
    const seenIds = new Set();
    let imported = 0;

    importData.forEach((raw) => {
      if (!raw || typeof raw !== 'object') return;
      let cid = (raw.customerId || raw.customer_id || raw.id || raw.CustomerId || '').toString().trim();
      if (!cid) {
        cid = getNextCustomerId(existing);
      }

      let cleanId = cid;
      let existingIndex = existing.findIndex(e => (e.customerId || '').toLowerCase() === cleanId.toLowerCase());

      if (existingIndex !== -1) {
        if (assignNewIfDuplicate) {
          cleanId = getNextCustomerId(existing);
          existingIndex = -1;
        } else if (!allowOverwrite) {
          return;
        }
      }

      const custName = (raw.name || raw.customerName || raw.customer_name || '').toString().trim();
      const rawPhone = (raw.phoneNumber || raw.phone || raw.phone_number || raw.mobile || raw.fullPhone || '').toString().trim();
      const custEmail = (raw.email || raw.customerEmail || raw.customer_email || '').toString().trim();
      const phoneFields = normalizePhoneFields(rawPhone, raw.country || raw.countryIso || '', raw.countryCode || '');

      let record = {
        customerId: cleanId,
        name: custName,
        ...phoneFields,
        email: custEmail,
        roomWidth: Number(raw.roomWidth || raw.room_width || raw.width || raw.Width) || 900,
        roomHeight: Number(raw.roomHeight || raw.room_height || raw.height || raw.Height) || 350,
        roomDepth: Number(raw.roomDepth || raw.room_depth || raw.depth || raw.Depth) || 200,
        cupboards: Math.max(1, Number(raw.cupboards || raw.cupboardCount || raw.units) || 1),
        shelves: Math.max(1, Math.min(10, Number(raw.shelves || raw.shelfCount || raw.shelvesPerUnit) || 1)),
        doorStyle: ['open', 'solid', 'sliding', 'toplift'].includes(String(raw.doorStyle || raw.door_style || raw.door).toLowerCase())
          ? String(raw.doorStyle || raw.door_style || raw.door).toLowerCase()
          : 'solid',
        doorsOpen: raw.doorsOpen || {},
        updatedAt: new Date().toISOString()
      };

      if (seenIds.has(cleanId.toLowerCase())) return;
      const validationError = validateCustomerData(record);
      if (validationError) return;

      if (existingIndex !== -1) {
        record = { ...existing[existingIndex], ...record };
        record.createdAt = existing[existingIndex].createdAt || new Date().toISOString();
        existing[existingIndex] = record;
      } else {
        record.createdAt = raw.createdAt || new Date().toISOString();
        existing.push(record);
      }
      seenIds.add(cleanId.toLowerCase());
      savedRecords.push(record);
      imported++;
    });

    if (imported === 0) {
      return res.status(400).json({ success: false, message: 'No valid customer records found in import payload.' });
    }

    if (writeCustomers(existing)) {
      const alter = readAlterData();
      alter.activityLog = alter.activityLog || [];
      alter.activityLog.push({
        timestamp: new Date().toISOString(),
        action: 'CUSTOMER_IMPORT',
        details: `Imported ${imported} customer record(s)`,
        count: imported
      });
      if (alter.activityLog.length > 500) {
        alter.activityLog = alter.activityLog.slice(-500);
      }
      writeAlterData(alter);
      console.log(`[IMPORT SUCCESS] Saved ${imported} customer(s) to library-customers.json. Total records: ${existing.length}`);
      res.json({ success: true, message: `Imported and saved ${imported} customer(s) to library-customers.json.`, count: imported, data: savedRecords });
    } else {
      res.status(500).json({ success: false, message: 'Failed to save customer data to library-customers.json file.' });
    }
  } catch (err) {
    next(err);
  }
});

// ──────────────────────────────────────────────
// REST API Routes for EXP 3 Alter / Custom Fields
// ──────────────────────────────────────────────
app.get('/api/alter/fields', (req, res) => {
  const alter = readAlterData();
  res.json({ success: true, data: alter });
});

app.post('/api/alter/fields', (req, res) => {
  const { name, label, type, required, options } = req.body || {};
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ success: false, message: 'Field name is required.' });
  }
  const cleanName = name.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
  const alter = readAlterData();
  if (alter.fields.some(f => f.name.toLowerCase() === cleanName)) {
    return res.status(409).json({ success: false, message: `Field "${cleanName}" already exists.` });
  }
  const newField = {
    id: 'field_' + Date.now(),
    name: cleanName,
    label: (label || cleanName).trim(),
    type: type || 'text',
    required: !!required,
    options: Array.isArray(options) ? options : [],
    createdAt: new Date().toISOString()
  };
  alter.fields.push(newField);
  alter.activityLog.push({
    timestamp: new Date().toISOString(),
    action: 'ADD_FIELD',
    details: `Added custom field: ${cleanName}`
  });
  if (writeAlterData(alter)) {
    res.status(201).json({ success: true, message: `Field "${cleanName}" added.`, data: newField });
  } else {
    res.status(500).json({ success: false, message: 'Failed to update alter.json.' });
  }
});

app.put('/api/alter/fields/:fieldName', (req, res) => {
  const fieldName = req.params.fieldName.trim().toLowerCase();
  const { newName, label, type, required, options } = req.body || {};
  const alter = readAlterData();
  const index = alter.fields.findIndex(f => f.name.toLowerCase() === fieldName);
  if (index === -1) {
    return res.status(404).json({ success: false, message: `Field "${fieldName}" not found.` });
  }
  const cleanNewName = newName ? newName.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_') : fieldName;
  if (cleanNewName !== fieldName && alter.fields.some(f => f.name.toLowerCase() === cleanNewName)) {
    return res.status(409).json({ success: false, message: `Field "${cleanNewName}" already exists.` });
  }
  const oldField = alter.fields[index];
  const updatedField = {
    ...oldField,
    name: cleanNewName,
    label: (label !== undefined ? label : oldField.label).trim(),
    type: type || oldField.type,
    required: required !== undefined ? !!required : oldField.required,
    options: Array.isArray(options) ? options : oldField.options,
    updatedAt: new Date().toISOString()
  };
  alter.fields[index] = updatedField;
  if (cleanNewName !== fieldName) {
    Object.keys(alter.customValues).forEach(custId => {
      if (alter.customValues[custId] && Object.prototype.hasOwnProperty.call(alter.customValues[custId], fieldName)) {
        alter.customValues[custId][cleanNewName] = alter.customValues[custId][fieldName];
        delete alter.customValues[custId][fieldName];
      }
    });
  }
  alter.activityLog.push({
    timestamp: new Date().toISOString(),
    action: cleanNewName !== fieldName ? 'RENAME_FIELD' : 'MODIFY_FIELD',
    details: cleanNewName !== fieldName ? `Renamed field "${fieldName}" to "${cleanNewName}"` : `Modified field "${fieldName}"`
  });
  if (writeAlterData(alter)) {
    res.json({ success: true, message: 'Field updated.', data: updatedField });
  } else {
    res.status(500).json({ success: false, message: 'Failed to update alter.json.' });
  }
});

app.delete('/api/alter/fields/:fieldName', (req, res) => {
  const fieldName = req.params.fieldName.trim().toLowerCase();
  const alter = readAlterData();
  const index = alter.fields.findIndex(f => f.name.toLowerCase() === fieldName);
  if (index === -1) {
    return res.status(404).json({ success: false, message: `Field "${fieldName}" not found.` });
  }
  const [removed] = alter.fields.splice(index, 1);
  Object.keys(alter.customValues).forEach(custId => {
    if (alter.customValues[custId]) {
      delete alter.customValues[custId][fieldName];
    }
  });
  alter.activityLog.push({
    timestamp: new Date().toISOString(),
    action: 'DROP_FIELD',
    details: `Dropped field "${fieldName}"`
  });
  if (writeAlterData(alter)) {
    res.json({ success: true, message: `Field "${fieldName}" dropped.`, data: removed });
  } else {
    res.status(500).json({ success: false, message: 'Failed to update alter.json.' });
  }
});

app.get('/api/alter/values/:customerId', (req, res) => {
  const custId = req.params.customerId;
  const alter = readAlterData();
  const values = alter.customValues[custId] || {};
  res.json({ success: true, customerId: custId, values });
});

app.post('/api/alter/values/:customerId', (req, res) => {
  const custId = req.params.customerId;
  const values = req.body && typeof req.body === 'object' ? req.body : {};
  const alter = readAlterData();
  alter.customValues[custId] = { ...(alter.customValues[custId] || {}), ...values };
  alter.activityLog = alter.activityLog || [];
  alter.activityLog.push({
    timestamp: new Date().toISOString(),
    action: 'UPDATE_CUSTOM_VALUES',
    customerId: custId,
    details: `Updated custom field values for ${custId}`,
    customFields: values
  });
  if (alter.activityLog.length > 500) {
    alter.activityLog = alter.activityLog.slice(-500);
  }
  if (writeAlterData(alter)) {
    res.json({ success: true, message: `Custom field values saved for ${custId}.`, values: alter.customValues[custId] });
  } else {
    res.status(500).json({ success: false, message: 'Failed to save alter.json values.' });
  }
});

// ──────────────────────────────────────────────
// Customer Activity Dashboard & Tracking API (Public Read-Only & Event Logging)
// ──────────────────────────────────────────────

function formatActivityLog(log, customers) {
  const custMap = new Map();
  (customers || []).forEach(c => {
    if (c.customerId) custMap.set(String(c.customerId).toUpperCase(), c.name || c.customerName || '');
  });

  return (log || []).map(entry => {
    const rawTs = entry.exactTimestamp || entry.timestamp || new Date().toISOString();
    const d = new Date(rawTs);
    const validDate = !isNaN(d.getTime());
    const cid = entry.customerId ? String(entry.customerId).trim().toUpperCase() : 'ANON-VISITOR';
    const cname = entry.customerName || custMap.get(cid) || 'Visitor';

    // Activity type mapping to clear descriptive actions
    let activityLabel = 'Application Activity';
    const act = String(entry.action || '');
    if (act === 'CUSTOMER_CREATE') activityLabel = 'Created a design';
    else if (act === 'CUSTOMER_UPDATE' || act === 'ADMIN_RECORD_UPDATE') activityLabel = 'Updated a design';
    else if (act === 'CUSTOMER_ALTER' || act === 'ADMIN_RECORD_ALTER') activityLabel = 'Altered cupboard design';
    else if (act === 'CUSTOMER_DELETED' || act === 'CUSTOMER_DESIGN_CLEARED' || act === 'ADMIN_RECORD_DELETE') activityLabel = 'Deleted a design';
    else if (act === 'CUSTOMER_OPEN') activityLabel = 'Accessed library visualizer & books';
    else if (act === 'SESSION_START') activityLabel = 'Started browser session';
    else if (act === 'ADMIN_LOGIN') activityLabel = 'Customer / Admin login';
    else if (act === 'ADMIN_LOGOUT') activityLabel = 'Customer / Admin logout';
    else activityLabel = act.replace(/_/g, ' ');

    const dateStr = validDate ? d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : '';
    const timeStr = validDate ? d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';

    return {
      customerId: cid,
      customerName: cname,
      action: act,
      activity: activityLabel,
      date: dateStr,
      time: timeStr,
      dateTime: validDate ? `${dateStr}, ${timeStr}` : 'Time not recorded',
      timestamp: rawTs,
      exactTimestamp: rawTs,
      details: entry.details || '',
      sessionDurationSeconds: entry.sessionDurationSeconds || 0
    };
  });
}

function calculateActivityStats(activityLog, customers) {
  const trackedCustomers = new Set();
  (customers || []).forEach(c => {
    if (c.customerId) trackedCustomers.add(String(c.customerId).toUpperCase());
  });

  let totalUpdates = 0;
  let totalSessions = 0;
  let totalTimeSeconds = 0;
  let totalLogins = 0;
  let totalLogouts = 0;
  let totalBooksAccessed = 0;

  (activityLog || []).forEach(a => {
    if (a.customerId && a.customerId !== 'ANON-VISITOR') {
      trackedCustomers.add(String(a.customerId).toUpperCase());
    }
    const act = String(a.action || '');
    if (act === 'CUSTOMER_UPDATE' || act === 'ADMIN_RECORD_UPDATE') {
      totalUpdates++;
    }
    if (act === 'SESSION_START' || act === 'CUSTOMER_OPEN' || act === 'ADMIN_LOGIN') {
      totalSessions++;
    }
    if (act === 'ADMIN_LOGIN') totalLogins++;
    if (act === 'ADMIN_LOGOUT') totalLogouts++;
    if (act === 'CUSTOMER_OPEN') totalBooksAccessed++;
    if (typeof a.sessionDurationSeconds === 'number' && a.sessionDurationSeconds > 0) {
      totalTimeSeconds += a.sessionDurationSeconds;
    }
  });

  // If session duration recorded is minimal, estimate baseline 90s per session for demonstration
  if (totalTimeSeconds === 0 && totalSessions > 0) {
    totalTimeSeconds = totalSessions * 90;
  }

  // Format time spent nicely (e.g. "1h 24m 30s" or "15m 45s")
  const hours = Math.floor(totalTimeSeconds / 3600);
  const minutes = Math.floor((totalTimeSeconds % 3600) / 60);
  const seconds = totalTimeSeconds % 60;
  let timeSpentFormatted = '';
  if (hours > 0) {
    timeSpentFormatted = `${hours}h ${minutes}m ${seconds}s`;
  } else if (minutes > 0) {
    timeSpentFormatted = `${minutes}m ${seconds}s`;
  } else {
    timeSpentFormatted = `${seconds}s`;
  }

  return {
    totalCustomersTracked: trackedCustomers.size,
    totalActivities: (activityLog || []).length,
    totalCustomerUpdates: Math.max(totalUpdates, customerUpdateTracker.getTotalUpdateCount()),
    totalCustomerSessions: Math.max(totalSessions, 1),
    totalLogins,
    totalLogouts,
    totalBooksAccessed,
    totalTimeSpentSeconds: totalTimeSeconds,
    totalTimeSpentFormatted: timeSpentFormatted
  };
}

// GET /api/alter/activity & /api/activity — Public read-only Customer Activity dashboard & log
const handleGetActivity = (req, res) => {
  const alter = readAlterData();
  const customers = readCustomers();
  const formattedLog = formatActivityLog(alter.activityLog || [], customers);
  const stats = calculateActivityStats(alter.activityLog || [], customers);
  const trackerStats = customerUpdateTracker.getStats();
  res.json({
    success: true,
    stats,
    trackerStats,
    countsByCustomer: trackerStats.countsByCustomer || {},
    log: formattedLog.slice().reverse() // Latest first!
  });
};
app.get('/api/alter/activity', handleGetActivity);
app.get('/api/activity', handleGetActivity);
app.get('/api/alter/log', handleGetActivity);

// GET /api/alter/activity/:customerId & /api/activity/:customerId — Activity filtered for specific customer
const handleGetCustomerActivity = (req, res) => {
  const customerId = String(req.params.customerId || '').trim();
  if (!customerId) {
    return res.status(400).json({ success: false, message: 'Customer ID is required.' });
  }
  const alter = readAlterData();
  const customers = readCustomers();
  const allFormatted = formatActivityLog(alter.activityLog || [], customers);
  const filtered = allFormatted.filter(entry =>
    String(entry.customerId || '').toLowerCase() === customerId.toLowerCase()
  );
  const stats = calculateActivityStats(alter.activityLog || [], customers);
  const custCount = customerUpdateTracker.getCustomerUpdateCount(customerId);
  const custObj = customers.find(c => String(c.customerId).toUpperCase() === customerId.toUpperCase());
  const custName = custObj ? custObj.name : (filtered[0] ? filtered[0].customerName : 'Customer ' + customerId);
  const lastActivity = filtered.length > 0 ? filtered[filtered.length - 1].dateTime : 'No activity yet';

  res.json({
    success: true,
    customerId: customerId.toUpperCase(),
    customerName: custName,
    customerUpdates: custCount,
    lastActivityTime: lastActivity,
    stats,
    log: filtered.slice().reverse() // Latest first
  });
};
app.get('/api/alter/activity/:customerId', handleGetCustomerActivity);
app.get('/api/activity/:customerId', handleGetCustomerActivity);

// POST /api/activity — Anonymous public event logging (session start, open, duration ping)
app.post('/api/activity', (req, res) => {
  try {
    const { customerId, customerName, action, details, sessionDurationSeconds } = req.body || {};
    const allowedActions = [
      'SESSION_START', 'CUSTOMER_OPEN', 'CUSTOMER_CREATE',
      'CUSTOMER_UPDATE', 'CUSTOMER_ALTER', 'CUSTOMER_DELETED'
    ];
    const safeAction = allowedActions.includes(action) ? action : 'SESSION_START';
    const customers = readCustomers();
    const cust = customerId ? customers.find(c => String(c.customerId).toUpperCase() === String(customerId).toUpperCase()) : null;
    const finalName = customerName || (cust ? cust.name : '') || 'Anonymous Visitor';

    const now = new Date();
    const duration = Math.max(0, Number(sessionDurationSeconds) || 0);

    const entry = {
      timestamp: now.toISOString(),
      exactTimestamp: now.toISOString(),
      date: now.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }),
      action: safeAction,
      customerId: customerId ? String(customerId).trim().toUpperCase() : (cust ? cust.customerId : 'ANON-VISITOR'),
      customerName: finalName,
      details: details || `Customer activity: ${safeAction}`,
      sessionDurationSeconds: duration
    };

    const alter = readAlterData();
    alter.activityLog = alter.activityLog || [];
    alter.activityLog.push(entry);
    if (alter.activityLog.length > 500) alter.activityLog = alter.activityLog.slice(-500);
    writeAlterData(alter);

    res.json({ success: true, entry });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Could not log activity' });
  }
});

// ──────────────────────────────────────────────
// Error handling middleware — NO silent recovery
// ──────────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error('[EXP 3 Server Error]:', err.message);
  if (res.headersSent) return next(err);
  if (err.code === 'DATA_FILE_MISSING') {
    return res.status(503).json({
      success: false,
      error: 'DATA_FILE_MISSING',
      message: `Customer database file is missing at: ${err.filePath}. Automatic recreation with empty array [] is disabled to prevent data loss. Please restore the file.`,
      path: err.filePath
    });
  }
  if (err.code === 'DATA_FILE_CORRUPT') {
    return res.status(500).json({
      success: false,
      error: 'DATA_FILE_CORRUPT',
      message: `Customer database file at ${err.filePath} is corrupted and contains invalid JSON. Original file has been backed up.`,
      path: err.filePath
    });
  }
  const statusCode = Number.isInteger(err.status) ? err.status : 500;
  res.status(statusCode).json({
    success: false,
    message: statusCode >= 500 ? (err.message || 'Unable to read or process customer data.') : 'Invalid request body.'
  });
});

// ──────────────────────────────────────────────
// Start Server
// ──────────────────────────────────────────────
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`\n🚀 Library Management Server running at:`);
    console.log(`   ➜ http://localhost:${PORT}`);
    console.log(`   ➜ API Base: http://localhost:${PORT}/api/customers\n`);
  });
}

module.exports = app;
