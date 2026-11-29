'use strict';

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

function cleanText(value, maxLength) {
  return String(value || '').trim().replace(/\s+/g, ' ').slice(0, maxLength);
}

function cleanList(value, maxItems, maxLength) {
  const list = Array.isArray(value) ? value : [];
  return [...new Set(list.map((item) => cleanText(item, maxLength)).filter(Boolean))].slice(0, maxItems);
}

// Saves an AI agent quote request into public.agent_requests (see sql/agent_requests.sql).
async function saveAgentRequest(req, res, { supabaseUrl, serviceKey, fullName, email, company, pageUrl }) {
  const body = req.body || {};
  const needs = String(body.needs || '').trim().slice(0, 5000);
  if (needs.length < 10) return res.status(400).json({ error: 'Please describe what you want to automate (at least 10 characters)' });

  const response = await fetch(`${supabaseUrl.replace(/\/+$/, '')}/rest/v1/agent_requests`, {
    method: 'POST',
    headers: supabaseHeaders(serviceKey, 'return=representation'),
    body: JSON.stringify({
      full_name: fullName,
      email,
      company: company || null,
      website: cleanText(body.website, 300) || null,
      phone: cleanText(body.phone, 60) || null,
      industry: cleanText(body.industry, 80) || null,
      agents: cleanList(body.agents, 30, 80),
      tools_used: cleanText(body.tools_used, 1000) || null,
      needs,
      timeline: cleanText(body.timeline, 60) || null,
      budget_range: cleanText(body.budget_range, 60) || null,
      source_agent: cleanText(body.source_agent, 80) || null,
      page_url: pageUrl || null,
      user_agent: String(req.headers['user-agent'] || '').slice(0, 500),
      status: 'new'
    })
  });
  const payload = await parseJsonSafe(response);
  if (!response.ok) {
    return res.status(500).json({
      error: 'Failed to save agent request',
      details: payload?.message || payload?.error || `supabase_${response.status}`
    });
  }
  const saved = Array.isArray(payload) ? payload[0] : payload;
  return res.status(200).json({ ok: true, type: 'agent_request', request_id: saved?.id || '' });
}

async function handler(req, res) {
  const { setCors } = await import('./_auth-utils.js');
  setCors(res, 'POST, OPTIONS');

  try {
    if (req.method === 'OPTIONS') return res.status(200).end();
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

    const SUPABASE_URL = getEnv('SUPABASE_URL');
    const SUPABASE_SERVICE_ROLE_KEY = getEnv('SUPABASE_SERVICE_ROLE_KEY');
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
      return res.status(500).json({
        error: 'Supabase not configured',
        details: 'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set'
      });
    }

    const fullName = cleanText(req.body?.full_name || req.body?.fullName, 120);
    const email = cleanText(req.body?.email, 160).toLowerCase();
    const company = cleanText(req.body?.company, 140);
    const message = String(req.body?.message || '').trim().slice(0, 5000);
    const pageUrl = String(req.body?.page_url || '').trim().slice(0, 500);
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    // Hidden honeypot field: real visitors never fill it, bots usually do. Pretend success.
    if (cleanText(req.body?.website_url, 200)) return res.status(200).json({ ok: true });

    if (fullName.length < 2) return res.status(400).json({ error: 'Full name is required' });
    if (!emailPattern.test(email)) return res.status(400).json({ error: 'A valid email address is required' });

    if (req.body?.type === 'agent_request') {
      return saveAgentRequest(req, res, {
        supabaseUrl: SUPABASE_URL,
        serviceKey: SUPABASE_SERVICE_ROLE_KEY,
        fullName,
        email,
        company,
        pageUrl
      });
    }

    if (message.length < 10) return res.status(400).json({ error: 'Message must be at least 10 characters' });

    const response = await fetch(`${SUPABASE_URL.replace(/\/+$/, '')}/rest/v1/contact_submissions`, {
      method: 'POST',
      headers: supabaseHeaders(SUPABASE_SERVICE_ROLE_KEY, 'return=representation'),
      body: JSON.stringify({
        full_name: fullName,
        email,
        company: company || null,
        message,
        page_url: pageUrl || null,
        user_agent: String(req.headers['user-agent'] || '').slice(0, 500),
        status: 'new'
      })
    });
    const payload = await parseJsonSafe(response);
    if (!response.ok) {
      return res.status(500).json({
        error: 'Failed to save contact submission',
        details: payload?.message || payload?.error || `supabase_${response.status}`
      });
    }

    const submission = Array.isArray(payload) ? payload[0] : payload;
    return res.status(200).json({ ok: true, submission_id: submission?.id || '' });
  } catch (err) {
    return res.status(500).json({ error: 'Contact submission failed', details: err?.message || 'Unknown error' });
  }
}

module.exports = handler;
module.exports.config = { runtime: 'nodejs' };
