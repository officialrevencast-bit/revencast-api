'use strict';

const crypto = require('crypto');
const { renderEmail, listTemplates, parseTemplateKey } = require('./_email-templates.js');

function getEnv(name) {
  return String(process.env[name] || '').trim();
}

function supabaseHeaders(serviceRoleKey, prefer = '') {
  return {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    'Content-Type': 'application/json',
    ...(prefer ? { Prefer: prefer } : {})
  };
}

async function parseJsonSafe(response) {
  const text = await response.text().catch(() => '');
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { error: text };
  }
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getFirstName(name, email) {
  const cleanName = String(name || '').trim();
  if (cleanName) return cleanName.split(/\s+/)[0];
  const local = String(email || '').split('@')[0];
  return local || 'there';
}

function getOrigin(req) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').trim();
  const proto = String(req.headers['x-forwarded-proto'] || 'https').trim();
  return host ? `${proto}://${host}` : 'https://www.revencast.com';
}

function buildTrackingId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now()}-${crypto.randomBytes(12).toString('hex')}`;
}

// Click and open tracking run through this API; link destinations always point at the website
// (templates build them on www.revencast.com, not on this API's host).
function buildTracking(req, trackingId) {
  const origin = getOrigin(req).replace(/\/+$/, '');
  const wrap = (destination) => {
    const click = new URL('/api/welcome-email', origin);
    click.searchParams.set('e', 'click');
    click.searchParams.set('t', trackingId);
    click.searchParams.set('u', destination);
    return click.toString();
  };
  const open = new URL('/api/welcome-email', origin);
  open.searchParams.set('e', 'open');
  open.searchParams.set('t', trackingId);
  return { wrap, openPixelUrl: open.toString() };
}

async function insertTrackingSend(row) {
  const SUPABASE_URL = getEnv('SUPABASE_URL');
  const SUPABASE_SERVICE_ROLE_KEY = getEnv('SUPABASE_SERVICE_ROLE_KEY');
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return false;
  try {
    const response = await fetch(`${SUPABASE_URL.replace(/\/+$/, '')}/rest/v1/reengagement_email_sends`, {
      method: 'POST',
      headers: supabaseHeaders(SUPABASE_SERVICE_ROLE_KEY, 'return=minimal'),
      body: JSON.stringify(row)
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function updateTrackingSend(trackingId, updates) {
  const SUPABASE_URL = getEnv('SUPABASE_URL');
  const SUPABASE_SERVICE_ROLE_KEY = getEnv('SUPABASE_SERVICE_ROLE_KEY');
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !trackingId) return;
  try {
    await fetch(`${SUPABASE_URL.replace(/\/+$/, '')}/rest/v1/reengagement_email_sends?tracking_id=eq.${encodeURIComponent(trackingId)}`, {
      method: 'PATCH',
      headers: supabaseHeaders(SUPABASE_SERVICE_ROLE_KEY, 'return=minimal'),
      body: JSON.stringify({ ...updates, updated_at: new Date().toISOString() })
    });
  } catch {}
}

async function insertTrackingEvent(row) {
  const SUPABASE_URL = getEnv('SUPABASE_URL');
  const SUPABASE_SERVICE_ROLE_KEY = getEnv('SUPABASE_SERVICE_ROLE_KEY');
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return;
  try {
    await fetch(`${SUPABASE_URL.replace(/\/+$/, '')}/rest/v1/reengagement_email_events`, {
      method: 'POST',
      headers: supabaseHeaders(SUPABASE_SERVICE_ROLE_KEY, 'return=minimal'),
      body: JSON.stringify(row)
    });
  } catch {}
}

function parseTrackingId(value) {
  return String(value || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120);
}

function safeTargetUrl(raw) {
  const fallback = 'https://www.revencast.com/pricing?return_context=simulation_resume&utm_source=email&utm_medium=reengagement&utm_campaign=preview_upgrade';
  const value = String(raw || '').trim();
  if (!value) return fallback;
  try {
    const url = new URL(value, 'https://www.revencast.com');
    const host = url.hostname.toLowerCase();
    if (host === 'revencast.com' || host === 'www.revencast.com') return url.toString();
  } catch {}
  return fallback;
}

async function getTrackingSendRow(trackingId) {
  const SUPABASE_URL = getEnv('SUPABASE_URL');
  const SUPABASE_SERVICE_ROLE_KEY = getEnv('SUPABASE_SERVICE_ROLE_KEY');
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !trackingId) return null;
  try {
    const response = await fetch(
      `${SUPABASE_URL.replace(/\/+$/, '')}/rest/v1/reengagement_email_sends?tracking_id=eq.${encodeURIComponent(trackingId)}&select=tracking_id,firebase_uid,email&limit=1`,
      { headers: supabaseHeaders(SUPABASE_SERVICE_ROLE_KEY) }
    );
    const payload = await parseJsonSafe(response);
    if (!response.ok) return null;
    return Array.isArray(payload) ? payload[0] : null;
  } catch {
    return null;
  }
}

function transparentGif() {
  return Buffer.from('R0lGODlhAQABAPAAAP///wAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64');
}

async function handleTrackingRequest(req, res) {
  const trackingId = parseTrackingId(req.query?.t);
  const eventType = String(req.query?.e || '').trim().toLowerCase() === 'click' ? 'click' : 'open';
  const targetUrl = safeTargetUrl(req.query?.u);

  if (trackingId) {
    try {
      const send = await getTrackingSendRow(trackingId);
      if (send) {
        await insertTrackingEvent({
          tracking_id: trackingId,
          event_type: eventType,
          firebase_uid: send.firebase_uid || null,
          email: send.email || null,
          target_url: eventType === 'click' ? targetUrl : null,
          user_agent: String(req.headers['user-agent'] || '').slice(0, 500),
          ip_address: String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim().slice(0, 120),
          referrer: String(req.headers.referer || req.headers.referrer || '').slice(0, 500)
        });
      }
    } catch {
      // Tracking must never block an email open pixel or click redirect.
    }
  }

  if (eventType === 'click') {
    res.statusCode = 302;
    res.setHeader('Location', targetUrl);
    return res.end();
  }

  const gif = transparentGif();
  res.setHeader('Content-Type', 'image/gif');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  res.setHeader('Content-Length', String(gif.length));
  return res.status(200).end(gif);
}

function buildWelcomeEmailHtml({ name, email }) {
  const firstName = escapeHtml(getFirstName(name, email));
  return `
    <div style="margin:0;padding:0;background:#0f1215;color:#f0f0f0;font-family:'Segoe UI',Arial,sans-serif;">
      <div style="display:none;max-height:0;overflow:hidden;opacity:0;">Your Revencast account is ready — run your first market validation simulation.</div>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#0f1215;padding:34px 16px;">
        <tr>
          <td align="center">
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;background:#1a1e24;border:1px solid rgba(94,211,243,.24);border-radius:20px;overflow:hidden;box-shadow:0 20px 50px rgba(0,0,0,.45),0 0 0 1px rgba(94,211,243,.05);">
              <tr>
                <td style="height:4px;background:linear-gradient(90deg,#5ed3f3,#1675a9,#5ed3f3);"></td>
              </tr>
              <tr>
                <td style="padding:36px 36px 26px;background:radial-gradient(circle at 15% 0%,rgba(94,211,243,.20),transparent 55%),linear-gradient(135deg,rgba(94,211,243,.14),rgba(22,117,169,.08));border-bottom:1px solid rgba(255,255,255,.06);">
                  <img src="https://www.revencast.com/logo/rbg.png" alt="Revencast" style="height:28px;width:auto;border:0;display:block;" />
                  <h1 style="margin:18px 0 0;font-size:30px;line-height:1.25;color:#ffffff;font-weight:800;letter-spacing:-.01em;">Welcome, ${firstName}</h1>
                  <p style="margin:12px 0 0;color:#b8c0c9;font-size:15px;line-height:1.75;max-width:480px;">Your Revencast account is ready. You can now validate product ideas with market signals, competitor context, pricing guidance, and execution-focused reports.</p>
                </td>
              </tr>
              <tr>
                <td style="padding:30px 36px 34px;">
                  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:separate;border-spacing:0 12px;">
                    <tr>
                      <td style="padding:18px 18px 18px 16px;background:rgba(255,255,255,.04);border:1px solid rgba(94,211,243,.16);border-radius:14px;">
                        <table role="presentation" cellspacing="0" cellpadding="0">
                          <tr>
                            <td>
                              <div style="color:#ffffff;font-weight:800;font-size:15px;">Run your first simulation</div>
                              <div style="margin-top:6px;color:#b0b0b0;font-size:14px;line-height:1.6;">Describe your idea, choose a target country, and generate a structured market validation report.</div>
                            </td>
                          </tr>
                        </table>
                      </td>
                    </tr>
                    <tr>
                      <td style="padding:18px 18px 18px 16px;background:rgba(255,255,255,.04);border:1px solid rgba(94,211,243,.16);border-radius:14px;">
                        <table role="presentation" cellspacing="0" cellpadding="0">
                          <tr>
                            <td>
                              <div style="color:#ffffff;font-weight:800;font-size:15px;">Read evidence-backed sections</div>
                              <div style="margin-top:6px;color:#b0b0b0;font-size:14px;line-height:1.6;">Each report is organized around opportunity, positioning, pricing, financials, risks, and roadmap decisions.</div>
                            </td>
                          </tr>
                        </table>
                      </td>
                    </tr>
                  </table>
                  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:24px;">
                    <tr>
                      <td>
                        <a href="https://revencast.com/simulation" style="display:inline-block;padding:14px 24px;border-radius:14px;background:linear-gradient(135deg,#5ed3f3,#1675a9);color:#0f1215;text-decoration:none;font-weight:900;font-size:15px;box-shadow:0 10px 24px rgba(94,211,243,.25);">Start a simulation &rarr;</a>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>
              <tr>
                <td style="padding:20px 36px;border-top:1px solid rgba(255,255,255,.08);background:rgba(255,255,255,.02);color:#7f8b99;font-size:12px;line-height:1.6;">
                  You are receiving this because an account was created for ${escapeHtml(email)}. Questions? Contact <a href="mailto:support@revencast.com" style="color:#5ed3f3;text-decoration:none;">support@revencast.com</a>.
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>
    </div>
  `;
}

async function handler(req, res) {
  const { authorizeRequest, setCors } = await import('./_auth-utils.js');
  setCors(res, 'GET, POST, OPTIONS');

  try {
    if (req.method === 'OPTIONS') return res.status(200).end();
    if (req.method === 'GET') return handleTrackingRequest(req, res);
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

    const auth = await authorizeRequest(req, res, {
      allowInternalSecret: false,
      allowBearer: true,
      allowAnonymous: false
    });
    if (!auth || !auth.ok) return;

    const RESEND_API_KEY = getEnv('RESEND_API_KEY');
    if (!RESEND_API_KEY) {
      return res.status(500).json({ error: 'RESEND_API_KEY is not configured' });
    }

    const action = String(req.body?.action || 'welcome').trim();

    // ─── Welcome Email Flow ───
    // DISABLED: welcome emails are now sent exclusively from the supabase-proxy handler
    // (ensureUserAccount → sendWelcomeEmail). This path is intentionally a no-op to avoid
    // duplicate sends. Returns 200 so any caller expecting a success response isn't broken.
    if (action === 'welcome') {
      return res.status(200).json({ ok: true, skipped: true, reason: 'Welcome email sending disabled on this endpoint' });
    }

    // ─── Admin email templates (admin console "Templates" tab) ───
    if (action === 'list_templates' || action === 'preview_template' || action === 'reengage') {
      const adminEmails = new Set([
        'nomanromane@gmail.com',
        'armaan2004ahmed@gmail.com',
      ]);
      const adminEmail = String(auth.email || '').trim().toLowerCase();
      if (!adminEmails.has(adminEmail)) {
        return res.status(403).json({ error: 'Only admins can use email templates' });
      }

      if (action === 'list_templates') {
        return res.status(200).json({ templates: listTemplates() });
      }

      // Renders the real email for the admin preview (nothing is sent or stored).
      if (action === 'preview_template') {
        const rendered = renderEmail(req.body?.template_key, {
          recipient: req.body?.recipient || {},
          subject: req.body?.subject_line,
          customBody: req.body?.custom_body
        });
        return res.status(200).json({ template_key: rendered.key, subject: rendered.subject, html: rendered.html, text: rendered.text });
      }

      const { recipients, custom_body, subject_line } = req.body || {};
      const templateKey = parseTemplateKey(req.body?.template_key);

      if (!Array.isArray(recipients) || recipients.length === 0) {
        return res.status(400).json({ error: 'recipients array is required with at least one recipient' });
      }
      if (recipients.length > 50) {
        return res.status(400).json({ error: 'Cannot send to more than 50 recipients at once' });
      }

      const errors = [];
      const seen = new Set();
      const jobs = [];
      for (const recipient of recipients) {
        const email = String(recipient?.email || '').trim().toLowerCase();
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          errors.push({ email, error: 'Missing or invalid email address' });
          continue;
        }
        if (seen.has(email)) continue;
        seen.add(email);
        const trackingId = buildTrackingId();
        const { wrap, openPixelUrl } = buildTracking(req, trackingId);
        const rendered = renderEmail(templateKey, {
          recipient: { ...recipient, email },
          subject: subject_line,
          customBody: custom_body,
          trackingId,
          wrap,
          openPixelUrl
        });
        jobs.push({ recipient, email, trackingId, rendered });
      }

      await Promise.all(jobs.map((job) => insertTrackingSend({
        tracking_id: job.trackingId,
        firebase_uid: String(job.recipient.firebase_uid || '').trim() || null,
        email: job.email,
        display_name: String(job.recipient.name || '').trim() || null,
        idea_name: String(job.recipient.idea_name || '').trim() || null,
        target_country: String(job.recipient.target_country || '').trim() || null,
        preview_report_id: String(job.recipient.preview_report_id || '').trim() || null,
        subject: job.rendered.subject,
        status: 'pending'
      })));

      // One Resend batch call per request (up to 100 emails) stays inside Resend's per-second rate limit.
      const results = [];
      if (jobs.length) {
        let ids = [];
        let batchError = '';
        try {
          const response = await fetch('https://api.resend.com/emails/batch', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${RESEND_API_KEY}`,
              'User-Agent': 'Revencast/1.0'
            },
            body: JSON.stringify(jobs.map((job) => ({
              from: 'Revencast Team <hello@revencast.com>',
              to: job.email,
              reply_to: 'support@revencast.com',
              subject: job.rendered.subject,
              html: job.rendered.html,
              text: job.rendered.text
            })))
          });
          const payload = await parseJsonSafe(response);
          if (response.ok) ids = Array.isArray(payload?.data) ? payload.data : [];
          else batchError = payload?.message || payload?.error || `resend_${response.status}`;
        } catch (err) {
          batchError = err?.message || 'Network error';
        }

        const sentAt = new Date().toISOString();
        await Promise.all(jobs.map(async (job, index) => {
          if (batchError) {
            await updateTrackingSend(job.trackingId, { status: 'failed', error: batchError });
            errors.push({ email: job.email, error: batchError });
            return;
          }
          const providerId = ids[index]?.id || null;
          await updateTrackingSend(job.trackingId, { status: 'sent', provider_email_id: providerId, sent_at: sentAt });
          await insertTrackingEvent({
            tracking_id: job.trackingId,
            event_type: 'sent',
            firebase_uid: String(job.recipient.firebase_uid || '').trim() || null,
            email: job.email
          });
          results.push({ email: job.email, status: 'sent', email_id: providerId || '', tracking_id: job.trackingId });
        }));
      }

      return res.status(200).json({
        ok: true,
        template_key: templateKey,
        sent_count: results.length,
        error_count: errors.length,
        results,
        errors: errors.length > 0 ? errors : undefined
      });
    }

    return res.status(400).json({ error: `Unknown action: ${action}` });

  } catch (err) {
    setCors(res, 'GET, POST, OPTIONS');
    return res.status(500).json({ error: 'Email request failed', details: err?.message || 'Unknown error' });
  }
}

module.exports = handler;
module.exports.config = { runtime: 'nodejs' };
