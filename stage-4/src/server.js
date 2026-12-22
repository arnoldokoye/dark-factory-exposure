import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DASHBOARD_CSP, DASHBOARD_HTML } from './dashboard.js';
import { makePlan } from './planner/index.js';
import { Store } from './store.js';
import {
  canonicalJson,
  compareStrings,
  extractBearerToken,
  extractIdempotencyKey,
  hasOwn,
  parseJsonBufferExact,
  sha256Hex,
  stringifyJsonExact,
  validateAcceptanceBody,
  validateAdvisoryBody,
  validateAmendmentBody,
  validateChangeBody,
  validateExploitedBody,
  validateExposuresQuery,
  validateFreezeBody,
  validatePlanBody,
  validateReadDaysQuery,
  validateReleaseBody,
  validateResetBody,
  validateScanBody,
  validateTokenBody,
  validateWithdrawalBody,
  validateYankBody,
} from './validate.js';
import { packageKey } from './versions.js';

const MAX_NORMAL_BODY = 16 * 1024 * 1024;
const MAX_BULK_BODY = 256 * 1024 * 1024;
const DASHBOARD_BUF = Buffer.from(DASHBOARD_HTML, 'utf8');

function errBody(code, message) {
  return { error: { code, message } };
}

function sendJson(res, status, obj) {
  sendJsonBytes(res, status, Buffer.from(stringifyJsonExact(obj), 'utf8'));
}

function sendJsonBytes(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': payload.length,
  });
  res.end(payload);
}

function sendDashboard(res) {
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': DASHBOARD_BUF.length,
    'Content-Security-Policy': DASHBOARD_CSP,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  res.end(DASHBOARD_BUF);
}

function sendNoContent(res) {
  res.writeHead(204);
  res.end();
}

function safeDecode(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let failed = false;

    req.on('data', (chunk) => {
      if (failed) return;
      total += chunk.length;
      if (total > maxBytes) {
        failed = true;
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (!failed) resolve(Buffer.concat(chunks));
    });

    req.on('error', (err) => {
      if (!failed) {
        failed = true;
        reject(err);
      }
    });
  });
}

function parseRawTarget(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0) return null;
  const qIdx = rawUrl.indexOf('?');
  const rawPath = qIdx === -1 ? rawUrl : rawUrl.slice(0, qIdx);
  const rawQuery = qIdx === -1 ? '' : rawUrl.slice(qIdx + 1);
  if (!rawPath.startsWith('/')) return null;
  return { rawPath, searchParams: new URLSearchParams(rawQuery) };
}

const ADVISORY_ACTIONS = {
  exploited: 'post_exploited',
  amendments: 'post_amendments',
  withdrawal: 'post_withdrawal',
};

function matchRoute(method, rawPath) {
  if (rawPath === '/health') {
    return method === 'GET' ? { kind: 'health', idempPath: rawPath } : { kind: 'method_not_allowed' };
  }
  if (rawPath === '/dashboard') {
    return method === 'GET' ? { kind: 'dashboard', idempPath: rawPath } : { kind: 'method_not_allowed' };
  }
  if (rawPath === '/_test/reset') {
    return method === 'POST' ? { kind: 'test_reset', idempPath: rawPath } : { kind: 'method_not_allowed' };
  }
  if (rawPath === '/_test/export') {
    return method === 'GET' ? { kind: 'test_export', idempPath: rawPath } : { kind: 'method_not_allowed' };
  }
  if (rawPath === '/_test/import') {
    return method === 'POST' ? { kind: 'test_import', idempPath: rawPath } : { kind: 'method_not_allowed' };
  }
  if (rawPath === '/tokens') {
    return method === 'POST' ? { kind: 'post_tokens', idempPath: rawPath } : { kind: 'method_not_allowed' };
  }
  if (rawPath === '/releases') {
    return method === 'POST' ? { kind: 'post_releases', idempPath: rawPath } : { kind: 'method_not_allowed' };
  }
  if (rawPath === '/yanks') {
    return method === 'POST' ? { kind: 'post_yanks', idempPath: rawPath } : { kind: 'method_not_allowed' };
  }
  if (rawPath === '/freezes') {
    return method === 'POST' ? { kind: 'post_freezes', idempPath: rawPath } : { kind: 'method_not_allowed' };
  }
  if (rawPath === '/advisories') {
    return method === 'POST' ? { kind: 'post_advisories', idempPath: rawPath } : { kind: 'method_not_allowed' };
  }
  if (rawPath === '/acceptances') {
    return method === 'POST' ? { kind: 'post_acceptances', idempPath: rawPath } : { kind: 'method_not_allowed' };
  }
  if (rawPath === '/exposures') {
    return method === 'GET' ? { kind: 'get_exposures', idempPath: rawPath } : { kind: 'method_not_allowed' };
  }
  if (rawPath === '/plans') {
    return method === 'POST' ? { kind: 'post_plans', idempPath: rawPath } : { kind: 'method_not_allowed' };
  }
  if (rawPath === '/summary') {
    return method === 'GET' ? { kind: 'get_summary', idempPath: rawPath } : { kind: 'method_not_allowed' };
  }

  const parts = rawPath.split('/');
  if (parts.length === 3 && parts[1] === 'advisories' && parts[2].length > 0) {
    const id = safeDecode(parts[2]);
    return method === 'GET'
      ? { kind: 'get_advisory', id, idempPath: id !== null ? `/advisories/${id}` : rawPath }
      : { kind: 'method_not_allowed' };
  }
  if (parts.length === 4 && parts[1] === 'advisories' && parts[2].length > 0 && hasOwn(ADVISORY_ACTIONS, parts[3])) {
    const id = safeDecode(parts[2]);
    return method === 'POST'
      ? { kind: ADVISORY_ACTIONS[parts[3]], id, idempPath: id !== null ? `/advisories/${id}/${parts[3]}` : rawPath }
      : { kind: 'method_not_allowed' };
  }
  if (parts.length === 3 && parts[1] === 'deployments' && parts[2].length > 0) {
    const id = safeDecode(parts[2]);
    return method === 'GET'
      ? { kind: 'get_deployment', id, idempPath: id !== null ? `/deployments/${id}` : rawPath }
      : { kind: 'method_not_allowed' };
  }
  if (parts.length === 4 && parts[1] === 'deployments' && parts[2].length > 0 && parts[3] === 'scans') {
    const id = safeDecode(parts[2]);
    return method === 'POST'
      ? { kind: 'post_scans', id, idempPath: id !== null ? `/deployments/${id}/scans` : rawPath }
      : { kind: 'method_not_allowed' };
  }
  if (parts.length === 4 && parts[1] === 'deployments' && parts[2].length > 0 && parts[3] === 'changes') {
    const id = safeDecode(parts[2]);
    return method === 'POST'
      ? { kind: 'post_changes', id, idempPath: id !== null ? `/deployments/${id}/changes` : rawPath }
      : { kind: 'method_not_allowed' };
  }

  return { kind: 'not_found' };
}

const ADVISORY_KINDS = new Set(['get_advisory', ...Object.values(ADVISORY_ACTIONS)]);

const ROUTE_ROLES = {
  post_tokens: new Set(['ops']),
  post_releases: new Set(['feed']),
  post_yanks: new Set(['feed']),
  post_freezes: new Set(['ops', 'team']),
  post_advisories: new Set(['feed']),
  post_exploited: new Set(['feed']),
  post_amendments: new Set(['feed']),
  post_withdrawal: new Set(['feed']),
  post_acceptances: new Set(['ops', 'team']),
  get_advisory: new Set(['ops']),
  post_scans: new Set(['scanner']),
  get_deployment: new Set(['ops', 'team']),
  post_changes: new Set(['ops']),
  get_exposures: new Set(['ops', 'team']),
  post_plans: new Set(['ops']),
  get_summary: new Set(['ops']),
};

export function createApp({ dbPath, planFn = makePlan } = {}) {
  const store = new Store(dbPath || path.join(process.env.DATA_DIR || '/data', 'exposure.db'));
  store.load();

  function handleKeyedSync(req, res, route, caller, rawBodyBuf) {
    const state = store.state;
    const idempPath = route.idempPath;

    // Step 4: Idempotency-Key + strict UTF-8 JSON body validation
    const keyRes = extractIdempotencyKey(req.rawHeaders);
    if (!keyRes.ok) {
      return sendJson(res, 422, errBody('validation_failed', keyRes.message));
    }
    const key = keyRes.value;

    const parsed = parseJsonBufferExact(rawBodyBuf);
    if (!parsed.ok) {
      return sendJson(res, 422, errBody('validation_failed', parsed.message));
    }

    let valRes;
    switch (route.kind) {
      case 'post_tokens': valRes = validateTokenBody(parsed.value); break;
      case 'post_releases': valRes = validateReleaseBody(parsed.value); break;
      case 'post_yanks': valRes = validateYankBody(parsed.value); break;
      case 'post_freezes': valRes = validateFreezeBody(parsed.value); break;
      case 'post_advisories': valRes = validateAdvisoryBody(parsed.value); break;
      case 'post_exploited': valRes = validateExploitedBody(parsed.value); break;
      case 'post_amendments':
        valRes = validateAmendmentBody(parsed.value, state.advisories.get(route.id).ecosystem);
        break;
      case 'post_withdrawal': valRes = validateWithdrawalBody(parsed.value); break;
      case 'post_acceptances': valRes = validateAcceptanceBody(parsed.value); break;
      case 'post_scans': valRes = validateScanBody(parsed.value); break;
      case 'post_changes': valRes = validateChangeBody(parsed.value); break;
      case 'post_plans': valRes = validatePlanBody(parsed.value); break;
      default:
        return sendJson(res, 404, errBody('not_found', 'not found'));
    }
    if (!valRes.ok) {
      return sendJson(res, 422, errBody('validation_failed', valRes.message));
    }

    const body = valRes.value;
    const bodyHash = sha256Hex(canonicalJson(parsed.value));

    // Step 5: Idempotency key lookup
    const existing = state.lookupIdempotency(caller.callerId, key);
    if (existing !== null) {
      if (existing.path === idempPath && existing.bodyHash === bodyHash) {
        return sendJson(res, existing.status, existing.response);
      }
      return sendJson(res, 409, errBody('idempotency_key_reuse', 'idempotency key reused with different request'));
    }

    // Step 6: stale_time
    let status;
    let response;
    let event = null;

    if (route.kind === 'post_scans' ? state.isStaleScan(body.day) : body.day < state.highestDay) {
      status = 409;
      response = errBody('stale_time', 'day is earlier than highest accepted day');
    } else {
      // Step 7: Domain state checks and decision
      switch (route.kind) {
        case 'post_tokens': {
          if (hasOwn(body, 'team_id') && !state.teams.has(body.team_id)) {
            status = 404;
            response = errBody('not_found', 'unknown team');
          } else if (state.seenTokens.has(body.token)) {
            status = 409;
            response = errBody('token_taken', 'token is already held or was previously held');
          } else {
            status = 200;
            response = {
              token: hasOwn(body, 'role')
                ? { role: body.role, day: body.day }
                : { team_id: body.team_id, day: body.day },
            };
            event = { type: 'token', body };
          }
          break;
        }

        case 'post_releases': {
          if (state.getReleasedVersion(body.ecosystem, body.package, body.version) !== null) {
            status = 409;
            response = errBody('already_released', 'release already exists');
          } else {
            status = 201;
            response = {
              release: {
                ecosystem: body.ecosystem,
                package: body.package,
                version: body.version,
                day: body.day,
                requires: body.requires.map((r) => ({
                  package: r.package,
                  range: { introduced: r.range.introduced, fixed: r.range.fixed },
                })),
              },
            };
            event = { type: 'release', body };
          }
          break;
        }

        case 'post_yanks': {
          const released = state.getReleasedVersion(body.ecosystem, body.package, body.version);
          if (released === null) {
            status = 409;
            response = errBody('unknown_release', 'package version has not been released');
          } else if (state.isYanked(body.ecosystem, body.package, body.version)) {
            status = 409;
            response = errBody('already_yanked', 'release is already yanked');
          } else {
            status = 200;
            response = {
              yank: {
                ecosystem: body.ecosystem,
                package: body.package,
                version: released,
                day: body.day,
              },
            };
            event = { type: 'yank', body };
          }
          break;
        }

        case 'post_freezes': {
          const dep = state.deployments.get(body.deployment_id);
          if (!dep || (caller.role === 'team' && dep.team_id !== caller.teamId)) {
            status = 404;
            response = errBody('not_found', 'deployment not found');
          } else {
            status = 201;
            response = {
              freeze: {
                deployment_id: body.deployment_id,
                from: body.from,
                until: body.until,
                day: body.day,
              },
            };
            event = { type: 'freeze', body };
          }
          break;
        }

        case 'post_advisories': {
          if (state.advisories.has(body.advisory_id)) {
            status = 409;
            response = errBody('already_exists', 'advisory already exists');
          } else {
            status = 201;
            response = {
              advisory: {
                advisory_id: body.advisory_id,
                ecosystem: body.ecosystem,
                package: body.package,
                ranges: body.ranges.map((r) => ({ introduced: r.introduced, fixed: r.fixed })),
                severity: body.severity,
                likelihood: body.likelihood,
                published_day: body.day,
                exploited_day: null,
                amended_day: null,
                withdrawn_day: null,
              },
            };
            event = { type: 'advisory', body };
          }
          break;
        }

        case 'post_exploited': {
          const adv = state.advisories.get(route.id);
          if (adv.withdrawn !== null) {
            status = 409;
            response = errBody('withdrawn', 'advisory is withdrawn');
          } else if (adv.exploited_day !== null) {
            status = 409;
            response = errBody('already_exploited', 'advisory already flagged exploited');
          } else if (body.since !== null && body.since < adv.published_day) {
            status = 409;
            response = errBody('before_publication', 'since is earlier than the publication');
          } else {
            status = 200;
            response = {
              advisory: { ...state.formatAdvisory(adv), exploited_day: body.since ?? body.day },
            };
            event = {
              type: 'exploited',
              advisory_id: route.id,
              body: body.since === null ? { day: body.day } : body,
            };
          }
          break;
        }

        case 'post_amendments': {
          const adv = state.advisories.get(route.id);
          if (adv.withdrawn !== null) {
            status = 409;
            response = errBody('withdrawn', 'advisory is withdrawn');
          } else {
            status = 200;
            response = {
              advisory: {
                ...state.formatAdvisory(adv),
                ...(body.ranges === null ? {} : { ranges: body.ranges }),
                ...(body.severity === null ? {} : { severity: body.severity }),
                amended_day: body.day,
              },
            };
            const given = Object.entries(body).filter(([, value]) => value !== null);
            event = { type: 'amendment', advisory_id: route.id, body: Object.fromEntries(given) };
          }
          break;
        }

        case 'post_withdrawal': {
          const adv = state.advisories.get(route.id);
          if (adv.withdrawn !== null) {
            status = 409;
            response = errBody('withdrawn', 'advisory is withdrawn');
          } else {
            status = 200;
            response = { advisory: { ...state.formatAdvisory(adv), withdrawn_day: body.day } };
            event = { type: 'withdrawal', advisory_id: route.id, body };
          }
          break;
        }

        case 'post_acceptances': {
          const dep = state.deployments.get(body.deployment_id);
          if (!dep || (caller.role === 'team' && dep.team_id !== caller.teamId)) {
            status = 404;
            response = errBody('not_found', 'deployment not found');
          } else if (!state.isExposed(body.deployment_id, body.advisory_id)) {
            status = 409;
            response = errBody('not_exposed', 'the deployment has no open exposure to the advisory');
          } else {
            status = 201;
            response = {
              acceptance: {
                deployment_id: body.deployment_id,
                advisory_id: body.advisory_id,
                from: body.day,
                until: body.until,
              },
            };
            event = { type: 'acceptance', body };
          }
          break;
        }

        case 'post_scans': {
          let missing = false;
          for (const item of body.packages) {
            if (state.getReleasedVersion(item.ecosystem, item.package, item.version) === null) {
              missing = true;
              break;
            }
          }
          if (missing) {
            status = 409;
            response = errBody('unknown_release', 'package version has not been released');
          } else {
            const dep = state.deployments.get(route.id);
            // a late scan leaves what runs now, and the last scan day, to the later one
            const last = dep.scans.at(-1);
            const isLast = !last || body.day >= last.day;
            const sortedPkgs = [...body.packages].sort((a, b) =>
              compareStrings(packageKey(a.ecosystem, a.package), packageKey(b.ecosystem, b.package))
            );
            status = 200;
            response = {
              deployment: {
                ...state.formatDeployment(dep),
                ...(isLast ? { packages: sortedPkgs, last_scan_day: body.day } : {}),
              },
            };
            event = { type: 'scan', deployment_id: route.id, body };
          }
          break;
        }

        case 'post_changes': {
          const dep = state.deployments.get(route.id);
          const nextCrit = hasOwn(body, 'criticality') ? body.criticality : dep.criticality;
          const nextWin = hasOwn(body, 'windows') ? [...body.windows] : [...dep.windows];
          status = 200;
          response = {
            deployment: {
              ...state.formatDeployment(dep),
              criticality: nextCrit,
              windows: nextWin,
            },
          };
          event = { type: 'change', deployment_id: route.id, body };
          break;
        }

        case 'post_plans': {
          if (state.plans.has(body.day)) {
            status = 409;
            response = errBody('already_planned', 'plan already exists for day');
          } else {
            const upgrades = planFn(state.buildPlannerInput(body.day, body.slots));
            status = 201;
            response = {
              plan: { day: body.day, slots: body.slots, upgrades },
            };
            event = { type: 'plan', body, upgrades };
          }
          break;
        }
      }
    }

    // Commit to SQLite BEFORE mutating memory or sending HTTP response
    try {
      store.appendAndApply({
        caller: caller.callerId,
        key,
        path: idempPath,
        bodyHash,
        status,
        response,
        event,
      });
    } catch {
      return sendJson(res, 500, errBody('internal_error', 'failed to persist state'));
    }

    return sendJson(res, status, response);
  }

  async function handleRequest(req, res) {
    const target = parseRawTarget(req.url || '/');
    if (!target) {
      return sendJson(res, 400, errBody('validation_failed', 'malformed request URL'));
    }

    const { rawPath, searchParams } = target;
    const method = req.method || 'GET';
    const route = matchRoute(method, rawPath);

    // Read raw body for POST requests before synchronous checks so HTTP/1.1 keep-alive stays clean
    // (Body is NOT decoded or validated until Step 4!)
    let rawBodyBuf = null;
    if (method === 'POST') {
      const maxBytes = (route.kind === 'test_reset' || route.kind === 'test_import')
        ? MAX_BULK_BODY
        : MAX_NORMAL_BODY;
      try {
        rawBodyBuf = await readBody(req, maxBytes);
      } catch (err) {
        if (err && err.message === 'PAYLOAD_TOO_LARGE') {
          return sendJson(res, 422, errBody('validation_failed', 'request body too large'));
        }
        return;
      }
    }

    if (route.kind === 'health') {
      return sendJson(res, 200, { status: 'ok' });
    }
    if (route.kind === 'dashboard') {
      return sendDashboard(res);
    }
    if (route.kind === 'not_found') {
      return sendJson(res, 404, errBody('not_found', 'not found'));
    }
    if (route.kind === 'method_not_allowed') {
      return sendJson(res, 405, errBody('method_not_allowed', 'method not allowed'));
    }

    if (route.kind === 'test_reset') {
      const parsed = parseJsonBufferExact(rawBodyBuf);
      if (!parsed.ok) {
        return sendJson(res, 422, errBody('validation_failed', parsed.message));
      }
      const val = validateResetBody(parsed.value);
      if (!val.ok) {
        return sendJson(res, 422, errBody('validation_failed', val.message));
      }
      try {
        store.reset(val.value);
      } catch {
        return sendJson(res, 500, errBody('internal_error', 'failed to persist reset'));
      }
      return sendNoContent(res);
    }

    if (route.kind === 'test_export') {
      return sendJsonBytes(res, 200, store.exportBytes());
    }

    if (route.kind === 'test_import') {
      const parsed = parseJsonBufferExact(rawBodyBuf);
      if (!parsed.ok) {
        return sendJson(res, 422, errBody('validation_failed', parsed.message));
      }
      let result;
      try {
        result = store.importDocument(parsed.value);
      } catch {
        return sendJson(res, 500, errBody('internal_error', 'failed to persist import'));
      }
      if (!result.ok) {
        return sendJson(res, 422, errBody('validation_failed', result.message));
      }
      return sendNoContent(res);
    }

    // Authenticated endpoints: strict §4 check order
    const state = store.state;

    // Step 1: Token
    const token = extractBearerToken(req.rawHeaders);
    const caller = token !== null ? state.authenticate(token) : null;
    if (!caller) {
      return sendJson(res, 401, errBody('unauthenticated', 'missing or unknown bearer token'));
    }

    // Step 2: Role / caller permission
    const allowedRoles = ROUTE_ROLES[route.kind];
    if (!allowedRoles || !allowedRoles.has(caller.role)) {
      return sendJson(res, 403, errBody('forbidden', 'caller is not allowed to perform this action'));
    }

    // Step 3: Path IDs
    if (ADVISORY_KINDS.has(route.kind)) {
      if (route.id === null || !state.advisories.has(route.id)) {
        return sendJson(res, 404, errBody('not_found', 'advisory not found'));
      }
    } else if (route.kind === 'post_scans' || route.kind === 'post_changes') {
      if (route.id === null || !state.deployments.has(route.id)) {
        return sendJson(res, 404, errBody('not_found', 'deployment not found'));
      }
    } else if (route.kind === 'get_deployment') {
      const dep = route.id !== null ? state.deployments.get(route.id) : null;
      if (!dep || (caller.role === 'team' && dep.team_id !== caller.teamId)) {
        return sendJson(res, 404, errBody('not_found', 'deployment not found'));
      }
      const q = validateReadDaysQuery(searchParams, state, false);
      if (!q.ok) {
        return sendJson(res, 422, errBody('validation_failed', q.message));
      }
      return sendJson(res, 200, { deployment: state.formatDeployment(dep, q.value.asOf) });
    }

    // Non-keyed GET endpoints
    if (route.kind === 'get_advisory') {
      return sendJson(res, 200, { advisory: state.formatAdvisory(state.advisories.get(route.id)) });
    }

    if (route.kind === 'get_summary') {
      const q = validateReadDaysQuery(searchParams, state, true);
      if (!q.ok) {
        return sendJson(res, 422, errBody('validation_failed', q.message));
      }
      return sendJson(res, 200, state.getSummary(q.value.asOf, q.value.known));
    }

    if (route.kind === 'get_exposures') {
      const q = validateExposuresQuery(searchParams, state);
      if (!q.ok) {
        return sendJson(res, 422, errBody('validation_failed', q.message));
      }
      if (q.value.deploymentId !== null) {
        const dep = state.deployments.get(q.value.deploymentId);
        if (!dep || (caller.role === 'team' && dep.team_id !== caller.teamId)) {
          return sendJson(res, 404, errBody('not_found', 'deployment not found'));
        }
      }
      return sendJson(res, 200, state.getExposures({ caller, ...q.value }));
    }

    // Keyed POST endpoints
    return handleKeyedSync(req, res, route, caller, rawBodyBuf);
  }

  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch(() => {
      if (!res.headersSent) {
        sendJson(res, 500, errBody('internal_error', 'unexpected server error'));
      }
    });
  });

  server.keepAliveTimeout = 60_000;
  server.headersTimeout = 65_000;

  return {
    server,
    store,
    close() {
      return new Promise((resolve) => {
        server.close(() => {
          store.close();
          resolve();
        });
      });
    },
  };
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(process.argv[1]);
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
}

if (isMainModule()) {
  const port = Number(process.env.PORT || 8080);
  const { server } = createApp();
  server.listen(port, '0.0.0.0', () => {
    // Ready
  });
}
