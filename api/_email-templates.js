'use strict';

/*
 * Revencast email templates (admin "Templates" tab).
 *
 * Every template shares one layout styled in the website's theme: light page,
 * white card, slate header band with the logo, blue -> violet buttons.
 * Styles are inline and table-based so they survive Gmail, Outlook and Apple Mail.
 *
 * renderEmail(key, options) returns { subject, html, text } and is used both for
 * sending (welcome-email.js, action "reengage") and for the admin preview
 * (action "preview_template"), so the preview is always the real email.
 */

const SITE_ORIGIN = 'https://www.revencast.com';

const C = {
  page: '#f1f4f9',
  card: '#ffffff',
  border: '#e4e9f1',
  ink: '#0e1726',
  text: '#3f4c60',
  muted: '#5a687e',
  subtle: '#7c8aa0',
  header: '#0b1220',
  blue: '#1675a9',
  blueSoft: '#eaf5fb',
  blueLine: '#cfe8f5',
  violet: '#6d4aff',
  violetSoft: '#f1edff',
  teal: '#0b7f72',
  tealSoft: '#e6f7f5',
  coral: '#d4521f',
  coralSoft: '#fff0e9',
};
const FONT = "'Plus Jakarta Sans','Manrope','Segoe UI',Arial,sans-serif";
const BODY_FONT = "'Manrope','Segoe UI',Arial,sans-serif";

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function firstNameOf(name, email) {
  const clean = String(name || '').trim();
  if (clean) return clean.split(/\s+/)[0];
  const local = String(email || '').split('@')[0];
  return local || 'there';
}

/* ---------- building blocks ---------- */

const p = (html, extra = '') => `<p style="margin:0 0 16px;color:${C.text};font-family:${BODY_FONT};font-size:15px;line-height:1.7;${extra}">${html}</p>`;

const h2 = (html) => `<h2 style="margin:0 0 8px;color:${C.ink};font-family:${FONT};font-size:19px;line-height:1.35;font-weight:800;">${html}</h2>`;

function button(label, url) {
  return `
    <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:8px auto 0;">
      <tr><td align="center" bgcolor="${C.blue}" style="border-radius:999px;background-color:${C.blue};background-image:linear-gradient(135deg,${C.blue},${C.violet});">
        <a href="${escapeHtml(url)}" style="display:inline-block;padding:15px 30px;border-radius:999px;color:#ffffff;font-family:${FONT};font-size:15px;font-weight:800;text-decoration:none;">${escapeHtml(label)}&nbsp;&rarr;</a>
      </td></tr>
    </table>`;
}

function box(inner, { bg = C.blueSoft, line = C.blueLine } = {}) {
  return `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 20px;border:1px solid ${line};border-radius:14px;background:${bg};">
      <tr><td style="padding:18px 20px;font-family:${BODY_FONT};color:${C.text};font-size:14px;line-height:1.65;">${inner}</td></tr>
    </table>`;
}

function numberedList(items) {
  return `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 20px;">
      ${items.map((item, i) => `
        <tr>
          <td width="40" valign="top" style="padding:0 0 12px;">
            <div style="width:28px;height:28px;line-height:28px;border-radius:8px;background:${C.violetSoft};color:${C.violet};font-family:${FONT};font-size:13px;font-weight:800;text-align:center;">${i + 1}</div>
          </td>
          <td valign="top" style="padding:3px 0 12px;font-family:${BODY_FONT};color:${C.text};font-size:14px;line-height:1.6;">${item}</td>
        </tr>`).join('')}
    </table>`;
}

function screenshot(src, alt, href) {
  const img = `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" width="536" style="display:block;width:100%;max-width:536px;height:auto;border:1px solid ${C.border};border-radius:12px;" />`;
  return `<div style="margin:4px 0 14px;">${href ? `<a href="${escapeHtml(href)}" style="text-decoration:none;">${img}</a>` : img}</div>`;
}

function chip(label, { bg = C.tealSoft, color = C.teal } = {}) {
  return `<span style="display:inline-block;padding:5px 12px;border-radius:999px;background:${bg};color:${color};font-family:${FONT};font-size:12px;font-weight:700;letter-spacing:.02em;">${escapeHtml(label)}</span>`;
}

/* ---------- dark mode ----------
   Mail apps that support it (Apple Mail, Outlook, several Android apps) switch to these colours when the
   reader's phone or computer is in dark mode. Elements get their dark-mode class automatically from
   their light-mode inline colour (see withDarkClasses), so templates only use the light palette. */
const DARK_RULES = [
  // [match in the inline style, class]
  [/(?:^|;)\s*color:#0e1726/i, 'dm-ink'],
  [/(?:^|;)\s*color:#3f4c60/i, 'dm-text'],
  [/(?:^|;)\s*color:#5a687e/i, 'dm-muted'],
  [/(?:^|;)\s*color:#7c8aa0/i, 'dm-subtle'],
  [/(?:^|;)\s*color:#1675a9/i, 'dm-link'],
  [/(?:^|;)\s*color:#0b7f72/i, 'dm-teal'],
  [/(?:^|;)\s*color:#6d4aff/i, 'dm-violet'],
  [/(?:^|;)\s*color:#d4521f/i, 'dm-coral'],
  [/(?:^|;)\s*background:#f1f4f9/i, 'dm-page'],
  [/(?:^|;)\s*background:#ffffff/i, 'dm-card'],
  [/(?:^|;)\s*background:#f7f9fc/i, 'dm-foot'],
  [/(?:^|;)\s*background:#eaf5fb/i, 'dm-box-blue'],
  [/(?:^|;)\s*background:#e6f7f5/i, 'dm-box-teal'],
  [/(?:^|;)\s*background:#f1edff/i, 'dm-box-violet'],
  [/(?:^|;)\s*background:#fff0e9/i, 'dm-box-coral'],
  [/border(?:-top)?:1px solid #e4e9f1/i, 'dm-line'],
];
const DARK_COLOURS = {
  'dm-ink': 'color:#f1f5fb', 'dm-text': 'color:#c3cede', 'dm-muted': 'color:#a3b1c6', 'dm-subtle': 'color:#8592a8',
  'dm-link': 'color:#4fb3e8', 'dm-teal': 'color:#2dd4bf', 'dm-violet': 'color:#b3a2ff', 'dm-coral': 'color:#ff8a5c',
};
const DARK_BACKGROUNDS = {
  'dm-page': 'background:#0b1220', 'dm-card': 'background:#131c2f', 'dm-foot': 'background:#0f1729',
  'dm-box-blue': 'background:#122a40;border-color:#1d4466', 'dm-box-teal': 'background:#0e2f2c;border-color:#165048',
  'dm-box-violet': 'background:#241d4d', 'dm-box-coral': 'background:#3a1d12;border-color:#6b3420',
  'dm-line': 'border-color:#24304a',
};
const important = (decls) => decls.split(';').map((d) => `${d} !important`).join(';');
const DARK_CSS = [
  ':root{color-scheme:light dark;supported-color-schemes:light dark;}',
  '@media (prefers-color-scheme: dark){',
  ...Object.entries({ ...DARK_BACKGROUNDS, ...DARK_COLOURS }).map(([cls, decls]) => `.${cls}{${important(decls)}}`),
  '}',
  // Outlook (web and apps) marks its dark mode with these attributes instead of the media query.
  ...Object.entries(DARK_COLOURS).map(([cls, decls]) => `[data-ogsc] .${cls}{${important(decls)}}`),
  ...Object.entries(DARK_BACKGROUNDS).map(([cls, decls]) => `[data-ogsb] .${cls}{${important(decls)}}`),
].join('');

function withDarkClasses(html) {
  return html.replace(/<([a-z][a-z0-9]*)(\s[^>]*?)?\sstyle="([^"]*)"/gi, (match, tag, attrs = '', style) => {
    const classes = DARK_RULES.filter(([re]) => re.test(style)).map(([, cls]) => cls);
    if (!classes.length || /\sclass="/i.test(attrs)) return match;
    return `<${tag}${attrs} class="${classes.join(' ')}" style="${style}"`;
  });
}

function layout({ preheader, eyebrow, title, intro, body, ctaLabel, ctaUrl, note, reason, openPixelUrl, assetOrigin }) {
  const origin = assetOrigin || SITE_ORIGIN;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="color-scheme" content="light dark" />
  <meta name="supported-color-schemes" content="light dark" />
  <style>${DARK_CSS}</style>
  <title>${escapeHtml(title.replace(/<[^>]+>/g, ''))}</title>
  <link href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;600;700&family=Plus+Jakarta+Sans:wght@700;800&display=swap" rel="stylesheet" />
</head>
<body style="margin:0;padding:0;background:${C.page};">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(preheader)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:${C.page};">
    <tr><td align="center" style="padding:32px 14px;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;background:${C.card};border:1px solid ${C.border};border-radius:20px;overflow:hidden;">
        <tr><td bgcolor="${C.blue}" style="height:4px;line-height:4px;font-size:0;background-color:${C.blue};background-image:linear-gradient(90deg,${C.blue},${C.violet},#f26b3a);">&nbsp;</td></tr>
        <tr><td bgcolor="${C.header}" style="padding:22px 32px;background:${C.header};">
          <a href="${SITE_ORIGIN}" style="text-decoration:none;"><img src="${origin}/logo/rbg.png" alt="Revencast" height="38" style="display:block;height:38px;width:auto;border:0;" /></a>
        </td></tr>
        <tr><td style="padding:32px 32px 8px;">
          ${eyebrow ? `<div style="margin:0 0 14px;">${eyebrow}</div>` : ''}
          <h1 style="margin:0 0 10px;color:${C.ink};font-family:${FONT};font-size:26px;line-height:1.25;font-weight:800;letter-spacing:-.01em;">${title}</h1>
          ${intro ? `<p style="margin:0 0 22px;color:${C.muted};font-family:${BODY_FONT};font-size:16px;line-height:1.6;">${intro}</p>` : ''}
          ${body}
        </td></tr>
        <tr><td align="center" style="padding:8px 32px 30px;">
          ${button(ctaLabel, ctaUrl)}
          ${note ? `<p style="margin:14px 0 0;color:${C.subtle};font-family:${BODY_FONT};font-size:13px;line-height:1.5;text-align:center;">${note}</p>` : ''}
        </td></tr>
        <tr><td style="padding:20px 32px;border-top:1px solid ${C.border};background:#f7f9fc;color:${C.subtle};font-family:${BODY_FONT};font-size:12px;line-height:1.65;">
          Questions? Just reply or write to <a href="mailto:support@revencast.com" style="color:${C.blue};text-decoration:none;font-weight:600;">support@revencast.com</a>.<br />
          ${reason}<br />
          <a href="${SITE_ORIGIN}" style="color:${C.subtle};text-decoration:underline;">revencast.com</a>
        </td></tr>
      </table>
      ${openPixelUrl ? `<img src="${escapeHtml(openPixelUrl)}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;" />` : ''}
    </td></tr>
  </table>
</body>
</html>`;
}

/* ---------- templates ---------- */
// Each template: metadata for the admin + html(ctx) + text(ctx).
// ctx = { firstName, idea, ideaDescription, country, credits, customBody, link(path, params), openPixelUrl, assetOrigin }

const TEMPLATES = {
  platform_update: {
    key: 'platform_update',
    label: "What's new: new website & AI agents",
    description: 'Introduces the redesigned website, the new AI agent service and where idea validation lives now. Includes screenshots.',
    audience: 'all_users',
    defaultSubject: '{name}, Revencast has a new look (and a new way to help you)',
    campaign: 'platform_update',
    medium: 'announcement',
    primaryPath: '/agents',
    needsLiveSite: true,
    html(ctx) {
      const img = (file) => `${ctx.assetOrigin || SITE_ORIGIN}/email/whats-new/${file}`;
      const body = ctx.customBody || `
        ${p(`Hi ${escapeHtml(ctx.firstName)}, we have rebuilt the Revencast website from the ground up. Here is a quick tour of what changed and what it means for you.`)}

        ${h2('1. A cleaner, faster Revencast')}
        ${p('Every page has a new design that is easier to read, with a <strong style="color:' + C.ink + ';">light and dark mode</strong> you can switch from the top bar.', 'margin-bottom:12px;')}
        ${screenshot(img('home.jpg'), 'The new Revencast homepage', ctx.link('/'))}

        <div style="height:14px;line-height:14px;font-size:0;">&nbsp;</div>
        ${h2('2. New: AI agents built for your business')}
        ${p('Beyond validating ideas, we now <strong style="color:' + C.ink + ';">design and build custom AI agents</strong> that answer leads, run email and ad campaigns, edit videos, handle support and take repetitive work off your team. They connect to the tools you already use, such as n8n, HubSpot, Gmail, Shopify and Slack.', 'margin-bottom:12px;')}
        ${screenshot(img('agents.jpg'), 'The AI agent catalog', ctx.link('/agents'))}
        ${p(`<a href="${escapeHtml(ctx.link('/agents'))}" style="color:${C.blue};font-weight:700;text-decoration:none;">Browse all 24 agent types &rarr;</a>`)}

        <div style="height:6px;line-height:6px;font-size:0;">&nbsp;</div>
        ${h2('3. Idea validation has its own home')}
        ${p(`Everything you used before is still here, now at <a href="${escapeHtml(ctx.link('/validate'))}" style="color:${C.blue};font-weight:700;text-decoration:none;">revencast.com/validate</a>.`, 'margin-bottom:12px;')}
        ${screenshot(img('validate.jpg'), 'Idea validation on the new website', ctx.link('/validate'))}
        ${box(`<strong style="color:${C.ink};">Nothing changes for your account.</strong> You sign in the same way, and your credits and saved reports are exactly where you left them.`, { bg: C.tealSoft, line: '#bfe9e3' })}

        ${h2('How getting an agent works')}
        ${numberedList([
          `<strong style="color:${C.ink};">Pick what you need.</strong> Browse the catalog or tell us about the task you want automated.`,
          `<strong style="color:${C.ink};">Book a free 30-minute call.</strong> We map your process and send a fixed quote.`,
          `<strong style="color:${C.ink};">We build and launch it.</strong> Connected to your tools, tested, and handed over with support.`,
        ])}
      `;
      return layout({
        preheader: 'A new design, light and dark mode, and custom AI agents for your business.',
        eyebrow: chip("What's new at Revencast", { bg: C.violetSoft, color: C.violet }),
        title: `${escapeHtml(ctx.firstName)}, Revencast has a fresh new look`,
        intro: 'A cleaner website, and a new way we can help your business grow: custom AI agents.',
        body,
        ctaLabel: 'Explore AI agents',
        ctaUrl: ctx.link('/agents'),
        note: `Prefer to keep validating ideas? <a href="${escapeHtml(ctx.link('/validate'))}" style="color:${C.blue};text-decoration:none;font-weight:600;">Validate a new idea</a>`,
        reason: 'You are getting this because you have a Revencast account.',
        openPixelUrl: ctx.openPixelUrl,
        assetOrigin: ctx.assetOrigin,
      });
    },
    text(ctx) {
      return [
        `Hi ${ctx.firstName},`, '',
        'We have rebuilt the Revencast website from the ground up. Here is what changed:', '',
        '1. A cleaner, faster Revencast, with light and dark mode.',
        '2. New: custom AI agents for your business. They answer leads, run campaigns, edit videos, handle support and connect to tools like n8n, HubSpot, Gmail, Shopify and Slack.',
        `   Browse the agents: ${ctx.link('/agents')}`,
        `3. Idea validation has its own home: ${ctx.link('/validate')}`, '',
        'Nothing changes for your account: same sign-in, same credits, same saved reports.', '',
        'How getting an agent works: pick what you need, book a free 30-minute call, and we build and launch it.', '',
        'Revencast Team',
      ].join('\n');
    },
  },

  onboarding_credits: {
    key: 'onboarding_credits',
    label: 'Free simulations reminder',
    description: 'Reminds users that they still have free idea validations in their account.',
    audience: 'free_credits',
    defaultSubject: 'Your free Revencast {simulation_label} {simulation_verb} ready',
    campaign: 'onboarding_simulations_reminder',
    medium: 'reengagement',
    primaryPath: '/simulation',
    html(ctx) {
      const n = ctx.credits;
      const plural = n === 1 ? '' : 's';
      const body = ctx.customBody || `
        ${p(`You have <strong style="color:${C.ink};">${n} free Revencast simulation${plural}</strong> waiting in your account. ${n === 1 ? 'Use it' : 'Use them'} to pressure-test the ideas worth pursuing before you commit more time, budget or momentum.`)}
        ${box(`
          <div style="text-align:center;">
            <div style="color:${C.blue};font-family:${FONT};font-size:34px;line-height:1;font-weight:800;">${n}</div>
            <div style="margin-top:6px;color:${C.ink};font-family:${FONT};font-size:15px;font-weight:800;">free idea validation${plural}</div>
            <div style="margin-top:6px;color:${C.muted};font-size:13px;">Market signals, competitor context, pricing guidance and practical next steps.</div>
          </div>`)}
        ${p('A strong idea deserves evidence, not guesswork. Start with the one decision you want to make with more confidence today.')}
      `;
      return layout({
        preheader: 'Your free Revencast simulations are ready when your next idea is.',
        eyebrow: chip('Free simulations'),
        title: `${escapeHtml(ctx.firstName)}, your free simulation${plural} ${n === 1 ? 'is' : 'are'} ready`,
        intro: 'Turn your next idea into a better-informed decision.',
        body,
        ctaLabel: `Start my free simulation${plural}`,
        ctaUrl: ctx.link('/simulation'),
        note: 'No checkout required. Your free simulations are already in your account.',
        reason: 'You are getting this because you have free simulations in your Revencast account.',
        openPixelUrl: ctx.openPixelUrl,
        assetOrigin: ctx.assetOrigin,
      });
    },
    text(ctx) {
      const n = ctx.credits;
      const plural = n === 1 ? '' : 's';
      return [
        `${ctx.firstName},`, '', `You have ${n} free Revencast simulation${plural} waiting in your account.`, '',
        'Use them to validate the ideas worth pursuing with market signals, competitor context, pricing guidance and practical next steps.', '',
        `Start your free simulation${plural}: ${ctx.link('/simulation')}`, '', 'No checkout required.', '', 'Revencast Team',
      ].join('\n');
    },
  },

  saved_preview: {
    key: 'saved_preview',
    label: 'Saved preview reminder',
    description: 'A gentle reminder that their free preview is saved and can be continued.',
    audience: 'free_credits',
    defaultSubject: 'Your Revencast preview is still saved',
    campaign: 'preview_upgrade',
    medium: 'reengagement',
    primaryPath: '/pricing',
    primaryParams: { return_context: 'simulation_resume' },
    html(ctx) {
      const idea = escapeHtml(ctx.idea);
      const country = escapeHtml(ctx.country);
      const notes = escapeHtml(ctx.ideaDescription);
      const row = (label, value) => `<tr><td width="80" style="padding:3px 0;color:${C.subtle};font-size:13px;">${label}</td><td style="padding:3px 0;color:${C.ink};font-size:14px;font-weight:600;">${value}</td></tr>`;
      const body = ctx.customBody || `
        ${p(`You started a Revencast preview for <strong style="color:${C.ink};">${idea}</strong>${country ? ` in ${country}` : ''}. It is still saved, so you can continue without entering the idea again.`)}
        ${box(`
          <div style="margin:0 0 8px;color:${C.blue};font-family:${FONT};font-size:12px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;">Your saved preview</div>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="font-family:${BODY_FONT};">
            ${row('Idea', idea)}
            ${country ? row('Market', country) : ''}
            ${notes ? row('Notes', notes) : ''}
            ${row('Status', `<span style="color:${C.teal};">Ready to continue</span>`)}
          </table>`)}
        ${p('Continuing uses the same idea and market inputs, and adds the deeper sections: competitors, financials, risks and an execution plan.')}
      `;
      return layout({
        preheader: `Your saved Revencast preview for ${ctx.idea} is ready to continue.`,
        eyebrow: chip('Saved preview'),
        title: `${escapeHtml(ctx.firstName)}, your preview is still saved`,
        intro: 'Pick up where you left off whenever you are ready.',
        body,
        ctaLabel: 'Continue saved preview',
        ctaUrl: ctx.link('/pricing', { return_context: 'simulation_resume' }),
        note: 'This opens your saved preview with your existing inputs.',
        reason: `You are getting this because you ran a free preview for "${idea}".`,
        openPixelUrl: ctx.openPixelUrl,
        assetOrigin: ctx.assetOrigin,
      });
    },
    text(ctx) {
      return [
        `${ctx.firstName},`, '',
        `You recently ran a free preview simulation for "${ctx.idea}"${ctx.country ? ` targeting the ${ctx.country} market.` : '.'}`, '',
        'Your preview is still saved, so you can continue without entering the idea again.', '',
        'The next step adds competitor context, financial estimates, risk notes and execution planning.', '',
        `Continue here: ${ctx.link('/pricing', { return_context: 'simulation_resume' })}`, '',
        'Revencast Team',
      ].join('\n');
    },
  },

  full_report: {
    key: 'full_report',
    label: 'Full report offer',
    description: 'Conversion-focused: what the full report includes, pricing and the credit pack.',
    audience: 'free_credits',
    defaultSubject: 'What people really think about "{idea}"',
    campaign: 'preview_upgrade',
    medium: 'reengagement',
    primaryPath: '/pricing',
    primaryParams: { return_context: 'simulation_resume' },
    html(ctx) {
      const idea = escapeHtml(ctx.idea);
      const country = escapeHtml(ctx.country);
      const strong = (t) => `<strong style="color:${C.ink};">${t}</strong>`;
      const body = ctx.customBody || `
        ${p(`You already ran a preview for <strong style="color:${C.ink};">${idea}</strong>${country ? ` in ${country}` : ''}. The preview gave you the first signals; the complete simulation adds the deeper business view.`)}
        <div style="margin:0 0 8px;color:${C.violet};font-family:${FONT};font-size:12px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;">The full report includes</div>
        ${numberedList([
          `${strong('Competitor context')} with positioning and pricing comparison`,
          `${strong('Financial estimates')} including revenue, costs and breakeven signals`,
          `${strong('Execution roadmap')} with milestones, KPIs and risk notes`,
          `${strong('Public sentiment')} pulled from forums and social discussion`,
        ])}
        ${p(`Validating more than one idea? Get <strong style="color:${C.ink};">5 simulations for $9.95</strong> and keep going without starting from scratch.`)}
        ${box(`<div style="text-align:center;color:${C.coral};font-weight:700;font-size:13px;">Early access pricing will not last. Lock in your rate now.</div>`, { bg: C.coralSoft, line: '#ffd5c2' })}
      `;
      return layout({
        preheader: `Your preview for ${ctx.idea} is saved. Unlock the full report when you are ready.`,
        eyebrow: chip('Full report', { bg: C.violetSoft, color: C.violet }),
        title: `${escapeHtml(ctx.firstName)}, continue the simulation for ${idea}`,
        intro: 'Your preview is saved. Complete it when you want the deeper analysis.',
        body,
        ctaLabel: 'Unlock full report for $1.99',
        ctaUrl: ctx.link('/pricing', { return_context: 'simulation_resume' }),
        note: 'Uses the idea and market you already entered.',
        reason: `You are getting this because you ran a free preview for "${idea}".`,
        openPixelUrl: ctx.openPixelUrl,
        assetOrigin: ctx.assetOrigin,
      });
    },
    text(ctx) {
      return [
        `${ctx.firstName},`, '',
        `You recently ran a free preview simulation for "${ctx.idea}"${ctx.country ? ` targeting the ${ctx.country} market.` : '.'}`, '',
        'Your preview is saved, so you can continue from the same idea and market inputs.', '',
        'Unlock your complete market validation report starting at $1.99 for a single simulation.',
        'It adds competitor context, financial estimates, risk notes and execution planning.', '',
        `Unlock full report: ${ctx.link('/pricing', { return_context: 'simulation_resume' })}`, '',
        'Revencast Team',
      ].join('\n');
    },
  },
};

const DEFAULT_TEMPLATE = 'saved_preview';

function parseTemplateKey(value) {
  const key = String(value || '').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(TEMPLATES, key) ? key : DEFAULT_TEMPLATE;
}

function listTemplates() {
  return Object.values(TEMPLATES).map(({ key, label, description, audience, defaultSubject, needsLiveSite }) => ({
    key, label, description, audience, default_subject: defaultSubject, needs_live_site: Boolean(needsLiveSite),
  }));
}

function normaliseRecipient(recipient = {}) {
  const email = String(recipient.email || '').trim().toLowerCase();
  const name = String(recipient.name || recipient.display_name || '').trim();
  const rawCredits = Number(recipient.onboarding_credits_remaining || 0);
  return {
    email,
    name,
    firstName: firstNameOf(name, email),
    idea: String(recipient.idea_name || '').trim() || 'your idea',
    ideaDescription: String(recipient.product_idea || '').trim(),
    country: String(recipient.target_country || '').trim(),
    credits: Math.max(1, Math.min(2, rawCredits || 2)),
  };
}

function fillSubject(subject, template, r) {
  const value = String(subject || '').trim() || template.defaultSubject;
  return value
    .replace(/\{idea\}/g, r.idea)
    .replace(/\{name\}/g, r.firstName)
    .replace(/\{country\}/g, r.country || 'your market')
    .replace(/\{credits\}/g, String(r.credits))
    .replace(/\{simulation_label\}/g, r.credits === 1 ? 'simulation' : 'simulations')
    .replace(/\{simulation_verb\}/g, r.credits === 1 ? 'is' : 'are');
}

/** Builds a website link with UTM tags; `wrap` turns it into a tracked click URL when sending. */
function makeLinker(template, { trackingId, wrap } = {}) {
  return (path, params = {}) => {
    const url = new URL(path, SITE_ORIGIN);
    Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
    url.searchParams.set('utm_source', 'email');
    url.searchParams.set('utm_medium', template.medium);
    url.searchParams.set('utm_campaign', template.campaign);
    if (trackingId) url.searchParams.set('email_tracking_id', trackingId);
    return wrap ? wrap(url.toString()) : url.toString();
  };
}

/**
 * @param {string} key template key
 * @param {object} options { recipient, subject, customBody, trackingId, wrap, openPixelUrl, assetOrigin }
 */
function renderEmail(key, options = {}) {
  const template = TEMPLATES[parseTemplateKey(key)];
  const r = normaliseRecipient(options.recipient);
  const link = makeLinker(template, { trackingId: options.trackingId, wrap: options.wrap });
  const ctx = {
    ...r,
    customBody: String(options.customBody || '').trim(),
    link,
    openPixelUrl: options.openPixelUrl || '',
    assetOrigin: options.assetOrigin || SITE_ORIGIN,
  };
  return {
    key: template.key,
    subject: fillSubject(options.subject, template, r),
    html: withDarkClasses(template.html(ctx)),
    text: template.text(ctx),
    destinationUrl: makeLinker(template, { trackingId: options.trackingId })(template.primaryPath, template.primaryParams || {}),
  };
}

module.exports = { TEMPLATES, SITE_ORIGIN, parseTemplateKey, listTemplates, renderEmail, escapeHtml, firstNameOf };
