/**
 * customerUpdateTracker.js
 * Feature: "Library Project – How Many Times Customer Is Updating"
 *
 * Express.js tracker module for EXP 4 that:
 * 1. Tracks how many times customer information is successfully updated (total and per customer).
 * 2. Counts ONLY successful updates after data is safely written to storage.
 * 3. Shows/returns the thank-you alert: "Thank you! Customer details updated successfully."
 * 4. Persists counts in count.json so they survive server restarts.
 * 5. Provides REST API endpoints on an Express router to inspect update counts.
 * 6. Avoids creating any duplicate Express servers or duplicate notification popups.
 *
 * Persistence:
 *   - count.json  → per-customer update counts (survives restart)
 *   - alter.json  → activity log (used as backup source if count.json is missing)
 */

const express = require('express');
const fs = require('fs');
const path = require('path');
const router = express.Router();

const THANK_YOU_MESSAGE = 'Thank you! Customer details updated successfully.';

// Path to count.json (set during init)
let configuredCountFile = null;
let configuredAlterFile = null;

// In-memory counter store: normalized customerId -> count of successful updates
const customerUpdateCounts = new Map();
let totalUpdateCount = 0;
let sessionUpdatesCount = 0;
const sessionUpdateHistory = [];

// ──────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────

/**
 * Normalize customer ID for consistent keying
 */
function normalizeCustomerId(id) {
  return String(id || '').trim().toUpperCase();
}

/**
 * Read count.json safely; returns {} on any error.
 */
function readCountFile() {
  if (!configuredCountFile) return {};
  try {
    if (!fs.existsSync(configuredCountFile)) return {};
    const raw = fs.readFileSync(configuredCountFile, 'utf8').trim();
    if (!raw) return {};
    return JSON.parse(raw);
  } catch (err) {
    console.error('[Tracker] Error reading count.json:', err.message);
    return {};
  }
}

/**
 * Write current in-memory counts to count.json (atomic write).
 * Primary target: root exp 4/count.json (single source of truth).
 * Mirror copy:    exp 4/data/count.json (backup for tooling).
 */
function writeCountFile() {
  if (!configuredCountFile) return;
  try {
    const obj = {};
    for (const [id, count] of customerUpdateCounts.entries()) {
      obj[id] = count;
    }
    const jsonStr = JSON.stringify(obj, null, 2);

    // Atomic write to primary (root count.json)
    const tempPath = configuredCountFile + '.tmp-' + Date.now();
    fs.writeFileSync(tempPath, jsonStr, 'utf8');
    fs.renameSync(tempPath, configuredCountFile);

    // Mirror to data/count.json as backup (best-effort, non-fatal)
    const dataCountFile = path.join(path.dirname(configuredCountFile), 'data', 'count.json');
    if (dataCountFile !== configuredCountFile && fs.existsSync(path.dirname(dataCountFile))) {
      try { fs.writeFileSync(dataCountFile, jsonStr, 'utf8'); } catch (_) {}
    }
  } catch (err) {
    console.error('[Tracker] Error writing count.json:', err.message);
  }
}

// ──────────────────────────────────────────────
// Initialisation
// ──────────────────────────────────────────────

/**
 * Initialize / hydrate counters.
 *
 * Priority:
 *   1. count.json (most reliable — explicit per-customer counts)
 *   2. alter.json activityLog (fallback if count.json is absent/empty)
 *
 * @param {string} alterFilePath  - Path to exp 4/data/alter.json
 * @param {string} countFilePath  - Path to exp 4/count.json (root — single source of truth)
 */
function initFromAlterFile(alterFilePath, countFilePath) {
  configuredAlterFile = alterFilePath;

  // Determine count.json path
  if (countFilePath) {
    configuredCountFile = countFilePath;
  } else if (alterFilePath) {
    configuredCountFile = path.join(path.dirname(alterFilePath), 'count.json');
  }

  customerUpdateCounts.clear();
  totalUpdateCount = 0;

  // --- Step 1: Try loading from count.json ---
  const saved = readCountFile();
  const hasCountFile = Object.keys(saved).length > 0;

  if (hasCountFile) {
    for (const [id, count] of Object.entries(saved)) {
      const normId = normalizeCustomerId(id);
      if (normId && typeof count === 'number' && count > 0) {
        customerUpdateCounts.set(normId, count);
        totalUpdateCount += count;
      }
    }
    console.log(`[Tracker] Loaded ${customerUpdateCounts.size} customers from count.json (total: ${totalUpdateCount} updates).`);
    return;
  }

  // --- Step 2: Fallback — rebuild from alter.json activityLog ---
  if (!alterFilePath || !fs.existsSync(alterFilePath)) return;
  try {
    const raw = fs.readFileSync(alterFilePath, 'utf8').trim();
    if (!raw) return;
    const parsed = JSON.parse(raw);
    const log = Array.isArray(parsed.activityLog) ? parsed.activityLog : [];

    log.forEach(entry => {
      if (!entry) return;
      const action = String(entry.action || '');
      if (
        action === 'CUSTOMER_UPDATE' ||
        action === 'ADMIN_RECORD_UPDATE' ||
        action === 'ADMIN_RECORD_ALTER'
      ) {
        const cid = normalizeCustomerId(entry.customerId);
        if (cid) {
          customerUpdateCounts.set(cid, (customerUpdateCounts.get(cid) || 0) + 1);
          totalUpdateCount += 1;
        }
      }
    });

    if (customerUpdateCounts.size > 0) {
      console.log(`[Tracker] Rebuilt ${customerUpdateCounts.size} customers from activityLog. Writing to count.json.`);
      writeCountFile(); // persist so future restarts use count.json directly
    }
  } catch (err) {
    console.error('[Tracker] Error loading from activity log:', err.message);
  }
}

// ──────────────────────────────────────────────
// Core tracking function
// ──────────────────────────────────────────────

/**
 * Record a successful customer update.
 * Called strictly AFTER a successful write to storage.
 *
 * @param {string} customerId  - The customer ID being updated
 * @param {object} customerData - Customer snapshot/data
 * @param {object} meta         - Context metadata (source, adminId, etc.)
 * @returns {object} Tracker result containing new count and thank-you message
 */
function trackUpdate(customerId, customerData = {}, meta = {}) {
  const normId = normalizeCustomerId(customerId);
  if (!normId) {
    return { success: false, message: 'Invalid customer ID for tracking update count.' };
  }

  const prevCount = customerUpdateCounts.get(normId) || 0;
  const newCount = prevCount + 1;
  customerUpdateCounts.set(normId, newCount);
  totalUpdateCount += 1;
  sessionUpdatesCount += 1;

  const eventRecord = {
    customerId: normId,
    customerName: customerData.name || customerData.customerName || undefined,
    updateCount: newCount,
    totalUpdatesSession: sessionUpdatesCount,
    totalUpdatesAllTime: totalUpdateCount,
    timestamp: new Date().toISOString(),
    source: meta.source || 'customer',
    details: meta.details || `Customer ${normId} updated details successfully`
  };

  sessionUpdateHistory.push(eventRecord);
  if (sessionUpdateHistory.length > 500) sessionUpdateHistory.shift();

  // Persist updated counts to count.json immediately
  writeCountFile();

  return {
    success: true,
    customerId: normId,
    updateCount: newCount,
    totalUpdates: totalUpdateCount,
    sessionUpdates: sessionUpdatesCount,
    timestamp: eventRecord.timestamp,
    message: THANK_YOU_MESSAGE
  };
}

/**
 * Get current update count for a specific customer
 */
function getCustomerUpdateCount(customerId) {
  return customerUpdateCounts.get(normalizeCustomerId(customerId)) || 0;
}

/**
 * Get total number of updates across all customers
 */
function getTotalUpdateCount() {
  return totalUpdateCount;
}

/**
 * Get comprehensive statistics of customer updates
 */
function getStats() {
  const byCustomer = {};
  for (const [id, count] of customerUpdateCounts.entries()) {
    byCustomer[id] = count;
  }
  return {
    success: true,
    totalUpdates: totalUpdateCount,
    sessionUpdates: sessionUpdatesCount,
    uniqueCustomersUpdated: customerUpdateCounts.size,
    countsByCustomer: byCustomer,
    thankYouMessage: THANK_YOU_MESSAGE,
    serverUptimeSeconds: Math.floor(process.uptime()),
    persistedViaCountJson: Boolean(configuredCountFile)
  };
}

// ──────────────────────────────────────────────
// Express Router Endpoints
// ──────────────────────────────────────────────

/**
 * GET /api/tracker/stats
 * Overview of how many times customers have updated
 */
router.get('/api/tracker/stats', (req, res) => {
  res.json(getStats());
});

/**
 * GET /api/tracker/counts
 * Returns key-value mapping of customerId -> update count
 */
router.get('/api/tracker/counts', (req, res) => {
  const byCustomer = {};
  for (const [id, count] of customerUpdateCounts.entries()) {
    byCustomer[id] = count;
  }
  res.json({
    success: true,
    totalUpdates: totalUpdateCount,
    sessionUpdates: sessionUpdatesCount,
    counts: byCustomer
  });
});

/**
 * GET /api/tracker/counts/:customerId
 * Get update count for a specific customer
 */
router.get('/api/tracker/counts/:customerId', (req, res) => {
  const normId = normalizeCustomerId(req.params.customerId);
  const count = customerUpdateCounts.get(normId) || 0;
  res.json({
    success: true,
    customerId: normId,
    updateCount: count,
    thankYouMessage: THANK_YOU_MESSAGE
  });
});

/**
 * GET /api/tracker/history
 * Returns recent update events in this session
 */
router.get('/api/tracker/history', (req, res) => {
  res.json({
    success: true,
    count: sessionUpdateHistory.length,
    history: sessionUpdateHistory.slice().reverse()
  });
});

module.exports = {
  router,
  trackUpdate,
  getCustomerUpdateCount,
  getTotalUpdateCount,
  getStats,
  initFromAlterFile,
  THANK_YOU_MESSAGE
};
