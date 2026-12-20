/* Community gallery. Reads data/*.json produced by scripts/build_site.py; never computes or edits scores.
 * Live rankings come from validate_indices.cjs (web/custom-index.js) at build time. giscus loads only in a detail view. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const SITE = JSON.parse($('site-config').textContent);
  const mark = $('aa-mark');
  const favicon = document.createElement('link');
  favicon.rel = 'icon'; favicon.href = mark.src; document.head.append(favicon);
  const footerMark = document.querySelector('.method-mark');
  if (footerMark) footerMark.innerHTML = `<img src="${mark.src}" alt="AA sliding rheostat mark" width="48" height="44">`;

  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const HALL_SIZE = 5;  // places listed per finished week and month
  // Tabs pick the like window; inside every window, equal likes show the newest index first.
  const SORTS = {
    week: {window: 'week', note: 'Likes this week'},
    month: {window: 'month', note: 'Likes this month'},
    all: {window: 'all_time', note: 'All likes'},
    newest: {window: null, note: 'Most recently published first'},
  };
  let sort = 'week';
  // Likes are 👍 reactions on each index's GitHub discussion. The Like button opens that discussion in a
  // new tab; on the detail page giscus (comments only) reports the live 👍 count, and it is reloaded
  // when the visitor comes back from GitHub so the number updates.
  // Two different numbers, never mixed:
  // - counted likes (likes.json): hourly, filtered by the anti-abuse rules; used by cards, sorting and the hall of fame;
  // - the live GitHub total (giscus metadata): raw 👍 on the discussion right now; shown only on the detail page,
  //   and only while it is known to be fresh. Unknown or refreshing values are never shown as numbers.
  const LIVE_TIMEOUT_MS = 15000;
  const AWAY_MS = 1000;  // leaving the page for longer than this (another tab, window or app) refreshes on return
  let currentSlug = null, liveTimer = null, awaySince = null;
  const live = {};  // slug -> {state: loading|refreshing|live|missing|failed|off, count, url, checkedAt, lastCount}
  let likesLoaded = false;
  const discussionUrl = slug => live[slug]?.url || catalog.indices.find(index => index.slug === slug)?.discussion_url
    || likes.indices?.[slug]?.discussion_url
    || `https://github.com/${SITE.repository}/discussions?discussions_q=${encodeURIComponent(`"aa-index:${slug}"`)}`;
  const giscusReady = Boolean(SITE.giscus && SITE.giscus.repo_id && SITE.giscus.category_id && !/^TODO/.test(SITE.giscus.repo_id) && !/^TODO/.test(SITE.giscus.category_id));
  let catalog = {indices: []}, likes = {indices: {}, windows: {}}, boards = {weekly: [], monthly: []};
  let toastTimer;

  function toast(message) {
    $('toast').textContent = message; $('toast').hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 2400);
  }
  async function load(url, fallback) {
    try {
      const response = await fetch(url, {cache: 'no-cache'});
      if (!response.ok) return fallback;
      return await response.json();
    } catch (_) { return fallback; }
  }
  const likeCount = (slug, window) => (window && likes.indices?.[slug]?.[window]) || 0;
  // A counted value is known only when likes.json loaded and its last run happened after the index was published.
  // Indices without a discussion entry have no counted likes (0); newer indices are "not counted yet".
  const counted = (slug, window) => {
    if (!likesLoaded) return {known: false, reason: 'Counted likes could not be loaded.'};
    const countedAt = Date.parse(likes.generated_at);
    if (!Number.isFinite(countedAt)) return {known: false, reason: 'Likes have not been counted yet; the first hourly count is pending.'};
    const index = catalog.indices.find(item => item.slug === slug);
    if (!likes.indices?.[slug] && Date.parse(index?.created_at) > countedAt) {
      return {known: false, reason: 'Published after the last hourly count; counted at the next update.'};
    }
    // Week and month counts belong to the period of the last run. Once that period has ended they are not this
    // period's counts, so they are not shown as such until the next hourly run (which may be late or fail).
    const period = periodOf(window);
    if (period && period.ended) return {known: false, reason: `${period.label} ended ${period.endText}; this ${period.noun}’s counts appear after the next hourly count (last count ${countedWhen(false)}).`};
    return {known: true, n: likeCount(slug, window)};
  };
  // Weeks (Monday–Sunday) and months follow California time, like the stats job.
  const TZ = 'America/Los_Angeles';
  const pacific = (iso, options) => new Intl.DateTimeFormat('en-US', {timeZone: TZ, ...options}).format(new Date(iso));
  const pacificTime = iso => pacific(iso, {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short'});
  function periodOf(window) {
    const info = likes.windows?.[window];
    if (!info || !info.start || !info.end) return null;
    const lastDay = new Date(Date.parse(info.end) - 1).toISOString();
    const sameMonth = pacific(info.start, {month: 'short'}) === pacific(lastDay, {month: 'short'});
    const range = window === 'week' ? `${pacific(info.start, {month: 'short', day: 'numeric'})}–${pacific(lastDay, sameMonth ? {day: 'numeric'} : {month: 'short', day: 'numeric'})}` : pacific(info.start, {month: 'long', year: 'numeric'});
    return {noun: window, key: info.key, range, label: window === 'week' ? `Week ${info.key} (${range})` : range,
      ended: Date.now() >= Date.parse(info.end), endText: pacificTime(info.end)};
  }
  const countedWhen = (prefix = true) => Number.isFinite(Date.parse(likes.generated_at)) ? `${prefix ? 'counted ' : ''}${pacificTime(likes.generated_at)}` : 'counted hourly';
  const COUNT_RULE = 'one per GitHub account; an author’s own like never counts; a like from an account under 30 days old counts once the account is 30 days old';
  const removedNote = slug => likes.indices?.[slug]?.removed_from_rankings || null;
  const pendingNote = slug => { const n = likesLoaded ? likes.indices?.[slug]?.pending || 0 : 0; return n ? `${n} more like${n === 1 ? '' : 's'} will count when ${n === 1 ? 'its account turns' : 'their accounts turn'} 30 days old` : ''; };
  const created = index => index.created_at || '';
  const byNewest = (a, b) => created(b).localeCompare(created(a)) || a.slug.localeCompare(b.slug);
  function sorted() {
    const window = SORTS[sort].window;
    if (!window) return [...catalog.indices].sort(byNewest);
    // Indices removed from rankings by maintainers (see community/moderation.json) are listed after the rest.
    // Counts that are not known (stale period, missing data) do not decide the order.
    const value = slug => { const c = counted(slug, window); return c.known ? c.n : 0; };
    return [...catalog.indices].sort((a, b) => Number(Boolean(removedNote(a.slug))) - Number(Boolean(removedNote(b.slug))) || value(b.slug) - value(a.slug) || byNewest(a, b));
  }
  function logo(row) {
    const brand = window.AABrands.forModel(row);
    return brand.data_uri ? `<span class="provider-logo" title="${escape(brand.name)}"><img src="${brand.data_uri}" alt="${escape(brand.name)} logo" width="22" height="22"></span>`
      : '<span class="provider-logo provider-unverified" aria-hidden="true"><span>◇</span></span>';
  }
  const brandStyle = row => { const brand = window.AABrands.forModel(row); return `--provider-color:${brand.color};--provider-tint:${brand.tint}`; };
  const indexLink = slug => `#index=${encodeURIComponent(slug)}`;
  const builderLink = index => `../#${new URLSearchParams({weights: index.weights.map(entry => `${entry.benchmark_id}:${entry.weight_percent}`).join(','), title: index.title})}`;
  const authorLink = author => `<a class="index-author" href="https://github.com/${encodeURIComponent(author)}" target="_blank" rel="noopener noreferrer">@${escape(author)}</a>`;
  const builtWith = index => `<span class="index-badge">${index.built_with === 'weight' ? 'Built by weight' : 'Built by ranking'}</span>`;
  const removedBadge = slug => { const note = removedNote(slug); return note ? `<span class="index-badge removed" title="${escape(`Removed from rankings by @${note.by} on ${pacific(note.at, {month: 'short', day: 'numeric', year: 'numeric'})}: ${note.reason}`)}">Removed from rankings</span>` : ''; };
  const driftBadge = index => index.drifted ? '<span class="index-badge drift" title="Benchmark data was updated after publication, so the ranking was recalculated and is now different.">Ranking changed since publication</span>' : '';
  const likeAction = slug => `<a class="like-split-action" href="${escape(discussionUrl(slug))}" target="_blank" rel="noopener noreferrer" data-like-slug="${escape(slug)}" title="Opens the index discussion on GitHub. Like it by adding a 👍 reaction to the first post (the smiley button under it); the ▲ upvote is not counted."><span aria-hidden="true">👍</span> Like on GitHub</a>`;
  // Hugging Face-style split control: the action ("Like") and the number are separate parts.
  // On cards the number is the counted (hourly, filtered) value for the selected window.
  const likeControl = (slug, window) => {
    const scope = {week: 'this week', month: 'this month'}[window] || 'in total';
    const value = counted(slug, window || 'all_time');
    const text = value.known ? value.n : '—';
    const pending = pendingNote(slug);
    const title = value.known ? `${value.n} counted 👍 ${scope} (${countedWhen()}; ${COUNT_RULE})${pending ? `. ${pending}.` : ''}` : value.reason;
    return `<span class="like-split">${likeAction(slug)}<span class="like-split-count counted" data-counted="${escape(slug)}" data-known="${value.known}" title="${escape(title)}" aria-label="${escape(value.known ? `${value.n} counted likes ${scope}` : value.reason)}">${text}<small>counted</small></span></span>`;
  };
  // Detail page: the live GitHub total with an explicit state, and the counted value on its own line.
  const LIVE_TEXT = {
    loading: ['…', 'Loading the raw 👍 total from GitHub…'],
    refreshing: ['…', 'Refreshing the raw 👍 total from GitHub…'],
    failed: ['?', 'Couldn’t load the raw 👍 total from GitHub.'],
    off: ['—', 'Live count unavailable: GitHub Discussions are not connected.'],
    missing: ['0', 'No discussion yet. It is created after publication, or by the first comment below.'],
  };
  function liveHTML(slug) {
    const entry = live[slug] || {state: 'loading'};
    const time = entry.checkedAt ? new Date(entry.checkedAt).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}) : '';
    let [text, status] = LIVE_TEXT[entry.state] || [];
    if (entry.state === 'live') { text = String(entry.count); status = `Raw 👍 total on GitHub, read live at ${time} (not filtered)`; }
    if ((entry.state === 'refreshing' || entry.state === 'failed') && entry.lastCount !== undefined) status += ` Last seen: ${entry.lastCount}${time ? ` at ${time}` : ''}.`;
    const retry = ['failed', 'live', 'missing'].includes(entry.state) ? ` <button type="button" class="link-button" data-live-refresh>${entry.state === 'failed' ? 'Retry' : 'Refresh'}</button>` : '';
    const busy = entry.state === 'loading' || entry.state === 'refreshing';
    return {count: `<span class="like-split-count live" data-like-count="${escape(slug)}" data-state="${entry.state}" aria-busy="${busy}" title="${escape(entry.state === 'live' ? `${entry.count} 👍 on GitHub (raw total, not filtered)` : status)}">${text}<small>live</small></span>`,
      status: `<span data-live-status>${escape(status)}</span>${retry}`};
  }
  function likePanelHTML(slug) {
    const value = counted(slug, 'all_time');
    const parts = liveHTML(slug);
    const pending = pendingNote(slug);
    return `<div class="like-panel"><span class="like-split large">${likeAction(slug)}${parts.count}</span><p class="like-status" role="status" aria-live="polite" data-live-line>${parts.status}</p><p class="like-status like-howto" data-like-howto>On GitHub, click the smiley button under the first post and choose 👍. The ▲ upvote arrow is not counted.</p><p class="like-status counted-line" data-counted-line>Counted for rankings: <b>${value.known ? value.n : '—'}</b> · ${value.known ? `${escape(countedWhen())} · ${COUNT_RULE}${pending ? ` · ${escape(pending)}` : ''}` : escape(value.reason)}</p></div>`;
  }
  function paintLive(slug) {
    if (slug !== currentSlug) return;
    const parts = liveHTML(slug);
    const count = document.querySelector(`#index-detail [data-like-count="${CSS.escape(slug)}"]`);
    if (count) count.outerHTML = parts.count;
    const line = document.querySelector('#index-detail [data-live-line]');
    if (line) line.innerHTML = parts.status;
    for (const link of document.querySelectorAll(`#index-detail [data-like-slug="${CSS.escape(slug)}"]`)) link.href = discussionUrl(slug);
  }
  function setLive(slug, patch) {
    const previous = live[slug] || {};
    // Leaving a known value keeps it only as "last seen", so it is never mistaken for the current count.
    const lastCount = ['live', 'missing'].includes(previous.state) ? previous.count : previous.lastCount;
    live[slug] = {...previous, lastCount, ...patch};
    if (patch.state !== 'loading' && patch.state !== 'refreshing') clearTimeout(liveTimer);
    paintLive(slug);
  }

  // Gallery rows show the release name; the full configuration name stays in the tooltip.
  function displayName(row) {
    return row.foundation_name || String(row.name || row.id).replace(/ \(source-published settings\)$/, '');
  }
  // A card is a thumbnail of the exported report: provider-colored bars on a fixed 0–100 scale.
  const SPARK_MAX_BARS = 10, SPARK_HEIGHT = 96;
  function sparkHTML(index) {
    const rows = index.live_ranking || [];
    const shown = rows.slice(0, SPARK_MAX_BARS);
    const label = shown.map(row => `${row.rank}. ${displayName(row)} ${row.score.toFixed(1)}`).join(', ');
    const bars = shown.map(row => {
      const height = Math.max(2, Math.round(SPARK_HEIGHT * Math.min(100, Math.max(0, row.score)) / 100));
      return `<div class="spark-col" style="${brandStyle(row)}" title="${escape(`${row.rank}. ${displayName(row)} · ${row.score.toFixed(1)}`)}"><span class="spark-score">${row.score.toFixed(0)}</span><i style="height:${height}px"></i>${logo(row)}</div>`;
    }).join('');
    const more = rows.length > shown.length ? `<span class="spark-more">+${rows.length - shown.length}</span>` : '';
    return `<div class="index-spark" role="img" aria-label="${escape(`Ranking: ${label}`)}">${bars}${more}</div>`;
  }
  function cardHTML(index) {
    const leader = (index.live_ranking || [])[0];
    const meta = `by ${authorLink(index.author)} <span class="index-meta-sep">·</span> ${index.weights.length} benchmark${index.weights.length === 1 ? '' : 's'} ${driftBadge(index)} ${removedBadge(index.slug)}`;
    return `<article class="index-card" data-slug="${escape(index.slug)}"><div class="index-card-head"><h3><a href="${indexLink(index.slug)}" data-open-index="${escape(index.slug)}">${escape(index.title)}</a></h3>${likeControl(index.slug, SORTS[sort].window || 'all_time')}</div><p class="index-meta">${meta}</p>${sparkHTML(index)}${leader ? `<p class="index-leader">#1 <strong>${escape(displayName(leader))}</strong></p>` : ''}</article>`;
  }


  function renderList() {
    const never = likesLoaded && !Number.isFinite(Date.parse(likes.generated_at));
    for (const button of document.querySelectorAll('[data-sort]')) button.setAttribute('aria-pressed', String(button.dataset.sort === sort));
    const period = periodOf(SORTS[sort].window);
    let note;
    if (sort === 'newest') note = SORTS.newest.note;
    else if (!likesLoaded) note = `${SORTS[sort].note}: counted likes could not be loaded, so the newest are shown first`;
    else if (never) note = `${SORTS[sort].note}: likes have not been counted yet (first hourly count pending), so the newest are shown first`;
    else if (period?.ended) note = `${period.label} ended ${period.endText} and this ${period.noun} has not been counted yet (last count ${countedWhen(false)}), so the newest are shown first`;
    else note = `${SORTS[sort].note}${period ? ` · ${period.label}, California time` : ''}, most liked first; ties show the newest first · ${countedWhen()} (${COUNT_RULE}); the index page also shows GitHub’s raw total`;
    $('sort-note').textContent = note;
    $('index-list').innerHTML = catalog.indices.length ? sorted().map(cardHTML).join('') : '<p class="community-empty">No indices published yet. Build one and use “Publish index”.</p>';
  }

  function renderHall() {
    const place = entry => {
      const known = catalog.indices.some(index => index.slug === entry.slug);
      const title = escape(entry.title || entry.slug);
      return `<li>${known ? `<a href="${indexLink(entry.slug)}">${title}</a>` : `<span>${title}</span>`}${entry.author ? ` <small>by @${escape(entry.author)}</small>` : ''}<span class="like-count">👍 ${entry.likes}</span></li>`;
    };
    const block = (kind, title, archives) => `<div class="hall-column"><h3>${title}</h3>${archives.length ? archives.map(archive => {
      const top = (archive.top || []).slice(0, HALL_SIZE);
      return `<div class="hall-period-block" data-period="${escape(archive.period)}"><p class="hall-period">${escape(archive.period)}</p>${top.length ? `<ol class="hall-list">${top.map(place).join('')}</ol>` : '<p class="community-empty">No likes</p>'}</div>`;
    }).join('') : `<p class="community-empty">No finished ${kind} with likes yet.</p>`}</div>`;
    // All-time is a live standing (not an archive), so it has a single list instead of periods.
    const allTime = (likes.top?.all_time || []).slice(0, HALL_SIZE).map(entry => {
      const index = catalog.indices.find(item => item.slug === entry.slug);
      return {...entry, title: entry.title || index?.title, author: entry.author || index?.author};
    });
    const allTimeBlock = `<div class="hall-column"><h3>Top ${HALL_SIZE} of all time</h3>${allTime.length ? `<div class="hall-period-block" data-period="all-time"><p class="hall-period">ALL LIKES SO FAR</p><ol class="hall-list">${allTime.map(place).join('')}</ol></div>` : '<p class="community-empty">No likes yet.</p>'}</div>`;
    const hallNote = '<p class="hall-note">Weeks run Monday to Sunday and months are calendar months, both in California time. Finished periods are archived once and never rewritten.</p>';
    $('hall-content').innerHTML = hallNote + block('weeks', `Top ${HALL_SIZE} of the week`, boards.weekly || []) + block('months', `Top ${HALL_SIZE} of the month`, boards.monthly || []) + allTimeBlock;
  }


  // The ranking uses the exact report drawn by the builder (web/chart.js), fed with this index's slice of the catalog.
  function reportAnswer(index) {
    const actual = (index.live_ranking || []).map(row => ({id: row.id, name: row.name, score: row.score, rank: row.rank}));
    const weights = index.weights.map(entry => ({benchmarkId: entry.benchmark_id, name: entry.name, weightPercent: entry.weight_percent, weight: entry.weight_percent / 100}));
    if (index.built_with === 'weight') return {actual, weights, rankingMode: 'benchmarks', weightSource: 'manual', realized: true, margin: null};
    return {actual, weights, rankingMode: 'full', weightSource: 'program', targetRanking: index.submitted_ranking, freeModelIds: [],
      realized: !index.drifted, margin: null};
  }
  function rankingChartHTML(index) {
    let svg = '';
    try { svg = window.AAChart.createReport(reportAnswer(index), index.report_data, {title: index.title, theme: 'editorial'}).svg; }
    catch (error) { console.error(error); }
    return `<section class="detail-section detail-report-section"><h3>Current results</h3><p class="section-note">Recalculated automatically whenever benchmark data is updated${catalog.as_of_date ? ` · data as of ${escape(catalog.as_of_date)}` : ''}. The recipe below never changes; only the scores behind it do.</p><div class="detail-report">${svg || '<p class="community-empty">This chart could not be drawn.</p>'}</div></section>`;
  }

  // How the index is composed: weight per domain and per ability/method, then every ingredient with its tags and source.
  const SEGMENT_COLORS = ['#b54c2e', '#58705b', '#4e6594', '#c08a3e', '#8b6aa5', '#2f7f86', '#a6566f', '#7a8a3a', '#6f7f99', '#b7ab87'];
  function shares(weights, dimension) {
    const totals = new Map();
    for (const entry of weights) {
      const tags = (entry.tags || []).filter(tag => tag.dimension === dimension);
      const labels = tags.length ? tags.map(tag => tag.label) : ['General'];
      for (const label of labels) totals.set(label, (totals.get(label) || 0) + entry.weight_percent / labels.length);
    }
    return [...totals].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }
  function shareBarHTML(title, parts) {
    const pct = value => `${Number.isInteger(value) ? value : value.toFixed(1)}%`;
    const segments = parts.map(([label, value], i) => `<i style="width:${value}%;background:${SEGMENT_COLORS[i % SEGMENT_COLORS.length]}" title="${escape(`${label} ${pct(value)}`)}"></i>`).join('');
    const legend = parts.map(([label, value], i) => `<li><span class="legend-swatch" style="background:${SEGMENT_COLORS[i % SEGMENT_COLORS.length]}"></span>${escape(label)} <b>${pct(value)}</b></li>`).join('');
    return `<div class="share-block"><p class="share-title">${title}</p><div class="share-bar" role="img" aria-label="${escape(title + ': ' + parts.map(([l, v]) => `${l} ${pct(v)}`).join(', '))}">${segments}</div><ul class="share-legend">${legend}</ul></div>`;
  }
  // Short, readable licence names; unknown or free-text notes are not shown to visitors.
  function licenseLabel(license) {
    const text = String(license || '').trim();
    const cc = text.match(/creativecommons\.org\/licenses\/([a-z-]+)\/([\d.]+)/i);
    if (cc) return `CC ${cc[1].toUpperCase()} ${cc[2]}`;
    if (!text || /^unknown/i.test(text) || text.length > 24) return '';
    return text;
  }
  function taxonomyHTML(index) {
    const weights = [...index.weights].sort((a, b) => b.weight_percent - a.weight_percent || a.name.localeCompare(b.name));
    const chips = (entry, dimension) => (entry.tags || []).filter(tag => tag.dimension === dimension).map(tag => `<span class="benchmark-tag-chip" data-dimension="${dimension}">${escape(tag.label)}</span>`).join('') || '<span class="tag-none">—</span>';
    const host = url => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch (_) { return ''; } };
    const rows = weights.map(entry => `<tr><td class="ingredient-weight"><b>${entry.weight_percent}%</b><span class="weight-mini"><i style="width:${entry.weight_percent}%"></i></span></td><td class="ingredient-name">${escape(entry.name)}${(entry.attributions || []).map(text => `<small class="ingredient-credit">${escape(text)}</small>`).join('')}<small>${entry.models_scored ? `${entry.models_scored} models scored` : ''}${licenseLabel(entry.license) ? ` · ${escape(licenseLabel(entry.license))}` : ''}</small></td><td>${chips(entry, 'content')}</td><td>${chips(entry, 'method')}</td><td class="ingredient-source">${entry.paper_url ? `<a href="${escape(entry.paper_url)}" target="_blank" rel="noopener noreferrer">Paper ↗</a>` : ''}${entry.homepage ? `<a href="${escape(entry.homepage)}" target="_blank" rel="noopener noreferrer">${escape(host(entry.homepage) || 'Benchmark site')} ↗</a>` : ''}${entry.paper_url || entry.homepage ? '' : '—'}</td></tr>`).join('');
    return `<section class="detail-section"><h3>The recipe <span>/ ${weights.length} benchmarks</span></h3><p class="section-note">Fixed by the author when the index was published: which benchmarks count and how much.</p><div class="share-grid">${shareBarHTML('By domain', shares(weights, 'content'))}${shareBarHTML('By ability / method', shares(weights, 'method'))}</div><p class="share-note">A benchmark with several tags splits its weight evenly across them.</p><div class="ingredient-table-wrap"><table class="ingredient-table"><thead><tr><th>Weight</th><th>Benchmark</th><th>Domain</th><th>Ability / method</th><th>Source</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
  }
  function removedDetail(slug) {
    const note = removedNote(slug);
    if (!note) return '';
    const record = /^https:\/\/github\.com\//.test(note.record) ? ` <a href="${escape(note.record)}" target="_blank" rel="noopener noreferrer">Decision record ↗</a>` : '';
    return `<p class="drift-note removed-note">Removed from rankings and the hall of fame by @${escape(note.by)} on ${escape(pacific(note.at, {month: 'long', day: 'numeric', year: 'numeric'}))}: ${escape(note.reason)}. Its likes are still counted and shown.${record}</p>`;
  }
  function renderDetail(index) {
    const repoUrl = `https://github.com/${SITE.repository}`;
    const discussion = likes.indices?.[index.slug]?.discussion_url;
    $('index-detail').innerHTML = `<div class="panel-heading detail-heading"><div><p class="eyebrow"><a href="#" data-back>← ALL POPULAR INDICES</a></p><h2 id="detail-title">${escape(index.title)}</h2><p class="index-meta">by ${authorLink(index.author)} ${builtWith(index)} ${driftBadge(index)}</p></div><div class="detail-actions">${likePanelHTML(index.slug)}<a id="open-in-builder" class="primary-button" href="${escape(builderLink(index))}">Open in builder <span aria-hidden="true">→</span></a><a class="secondary-button" href="${repoUrl}/blob/main/indices/${encodeURIComponent(index.slug)}.json" target="_blank" rel="noopener noreferrer">Source JSON <span aria-hidden="true">↗</span></a></div></div>${index.description ? `<p class="detail-description">${escape(index.description)}</p>` : ''}${index.drifted ? `<p class="drift-note">Benchmark data was updated after this index was published, so its ranking changed. At publication the order was ${index.submitted_ranking.map(id => escape(displayName((index.live_ranking || []).find(row => row.id === id) || {id}))).join(' &gt; ')}.</p>` : ''}${removedDetail(index.slug)}${rankingChartHTML(index)}${taxonomyHTML(index)}<p class="result-footnote">Each model’s score is the weighted sum of its published benchmark scores on a 0–100 scale, recalculated from the latest data. Missing scores are never filled in.</p><div class="discussion-block"><div class="discussion-heading"><h3>Discuss</h3>${discussion ? `<a href="${escape(discussion)}" target="_blank" rel="noopener noreferrer">Open on GitHub ↗</a>` : ''}</div><p class="small-note">To like this index, use <strong>👍 Like on GitHub</strong>, then add a 👍 reaction to the discussion’s first post with the smiley button under it (GitHub sign-in). The ▲ upvote arrow is not counted. The number next to the button is GitHub’s raw 👍 total, read live. Rankings and the hall of fame use the counted number instead: 👍 only, recounted hourly, ${COUNT_RULE}. Comments below appear on the same discussion.</p><div id="giscus-frame" class="giscus-frame"></div></div>`;
    currentSlug = index.slug;
    loadComments(index.slug);
    loadCounter(index.slug, live[index.slug]?.state === 'live' ? 'refreshing' : 'loading');
  }

  // Comments and the like count use separate giscus iframes, so refreshing the count can never reload the
  // comment box and lose an unsent draft. The comment widget (official client.js) loads once per detail view.
  function loadComments(slug) {
    const frame = $('giscus-frame');
    if (!giscusReady) {
      frame.innerHTML = '<p class="community-empty">Likes and comments open once GitHub Discussions are connected for this site.</p>';
      return;
    }
    const script = document.createElement('script');
    const attributes = {src: 'https://giscus.app/client.js', 'data-repo': SITE.repository, 'data-repo-id': SITE.giscus.repo_id,
      'data-category': SITE.giscus.category, 'data-category-id': SITE.giscus.category_id, 'data-mapping': 'specific',
      'data-term': `aa-index:${slug}`, 'data-strict': '1', 'data-reactions-enabled': '0', 'data-emit-metadata': '0',
      'data-input-position': 'top', 'data-theme': 'light', 'data-lang': 'en', crossorigin: 'anonymous'};
    for (const [key, value] of Object.entries(attributes)) script.setAttribute(key, value);
    script.async = true;
    frame.replaceChildren(script);
  }
  // The counter is a hidden, signed-out giscus widget for the same discussion, built with the same parameters
  // client.js uses. Each (re)load replaces only this iframe. Its messages are consumed by the listener below
  // and never reach client.js, so they cannot resize or reset the comment widget.
  function counterSrc(slug) {
    const origin = new URL(location.href);
    origin.searchParams.delete('giscus'); origin.hash = '';
    const params = {origin: origin.toString(), session: '', theme: 'light', reactionsEnabled: '0', emitMetadata: '1', inputPosition: 'top',
      repo: SITE.repository, repoId: SITE.giscus.repo_id, category: SITE.giscus.category, categoryId: SITE.giscus.category_id,
      strict: '1', description: '', backLink: origin.toString(), term: `aa-index:${slug}`};
    return `https://giscus.app/en/widget?${new URLSearchParams(params)}`;
  }
  function loadCounter(slug, state = 'loading') {
    if (!giscusReady) { setLive(slug, {state: 'off'}); return; }
    setLive(slug, {state});
    clearTimeout(liveTimer);
    liveTimer = setTimeout(() => { if (['loading', 'refreshing'].includes(live[slug]?.state)) setLive(slug, {state: 'failed'}); }, LIVE_TIMEOUT_MS);
    let holder = $('like-counter');
    if (!holder) {
      holder = document.createElement('div');
      holder.id = 'like-counter'; holder.className = 'like-counter'; holder.setAttribute('aria-hidden', 'true');
      document.body.append(holder);
    }
    const iframe = document.createElement('iframe');
    iframe.title = 'Like counter'; iframe.tabIndex = -1; iframe.src = counterSrc(slug);
    iframe.dataset.slug = slug;
    holder.replaceChildren(iframe);
  }

  // giscus metadata carries the discussion URL and per-reaction counts even with reactions hidden.
  // Only the current counter iframe may report: messages from a replaced (older) counter are dropped, so a slow
  // earlier request can never overwrite a newer state. This listener is registered before client.js loads, so
  // stopImmediatePropagation keeps counter messages away from client.js (which does not check the sender).
  const counterFrame = () => $('like-counter')?.querySelector('iframe') || null;
  addEventListener('message', event => {
    if (event.origin !== 'https://giscus.app') return;
    const frame = counterFrame();
    const fromCounter = Boolean(frame && event.source && event.source === frame.contentWindow);
    const fromOldCounter = !fromCounter && event.source && ![...document.querySelectorAll('#giscus-frame iframe')].some(item => item.contentWindow === event.source);
    if (fromCounter || fromOldCounter) event.stopImmediatePropagation();
    if (!fromCounter || frame.dataset.slug !== currentSlug) return;
    const data = event.data?.giscus;
    if (!data) return;
    if (data.error) {
      // "Discussion not found" is a definite answer (no discussion, so no 👍); anything else leaves the count unknown.
      setLive(currentSlug, /discussion not found/i.test(String(data.error)) ? {state: 'missing', count: 0, checkedAt: Date.now()} : {state: 'failed'});
      return;
    }
    const discussion = data.discussion;
    if (!discussion) return;
    const count = discussion.reactions?.THUMBS_UP?.count;
    if (!Number.isInteger(count)) { setLive(currentSlug, {state: 'failed'}); return; }
    setLive(currentSlug, {state: 'live', count, url: typeof discussion.url === 'string' && discussion.url.startsWith('https://github.com/') ? discussion.url : live[currentSlug]?.url, checkedAt: Date.now()});
  });
  // giscus does not refetch when the visitor comes back, so the page reloads the counter. "Away" means the tab was
  // hidden or the window lost focus (GitHub may open in another window that leaves this one visible). Focus moving
  // into the comment iframe is not "away": document.hasFocus() stays true.
  const isAway = () => document.visibilityState === 'hidden' || !document.hasFocus();
  function checkPresence() {
    if (!currentSlug || $('index-detail').hidden) { awaySince = null; return; }
    if (isAway()) { if (awaySince === null) awaySince = performance.now(); return; }  // monotonic: unaffected by clock changes
    if (awaySince === null) return;
    const away = performance.now() - awaySince;
    awaySince = null;
    if (away < AWAY_MS || !giscusReady) return;
    loadCounter(currentSlug, 'refreshing');  // only the hidden counter; the comment box and any draft stay as they are
  }
  document.addEventListener('visibilitychange', checkPresence);
  addEventListener('blur', () => setTimeout(checkPresence, 0));
  addEventListener('focus', checkPresence);
  addEventListener('pageshow', checkPresence);
  setInterval(checkPresence, 500);  // focus events are not delivered while focus sits inside the giscus iframe

  function route() {
    const slug = new URLSearchParams(location.hash.slice(1)).get('index');
    const index = slug && catalog.indices.find(item => item.slug === slug);
    const detail = Boolean(index);
    // Setting location.hash fires both popstate and hashchange; render (and load giscus) once per detail.
    if (detail && index.slug === currentSlug && !$('index-detail').hidden) return;
    $('gallery').hidden = detail; $('hall-of-fame').hidden = detail; $('index-detail').hidden = !detail;
    if (detail) { renderDetail(index); $('index-detail').scrollIntoView({block: 'start'}); }
    else {
      $('index-detail').replaceChildren();
      $('like-counter')?.replaceChildren();
      currentSlug = null; clearTimeout(liveTimer);
      if (slug) toast('That index is not published (yet).');
    }
  }

  document.querySelector('.sort-tabs').addEventListener('click', event => {
    const button = event.target.closest('[data-sort]');
    if (!button) return;
    sort = button.dataset.sort; renderList();
  });
  // The whole card opens the detail view; real links inside it (title, author) keep their own behaviour.
  $('index-list').addEventListener('click', event => {
    const like = event.target.closest('[data-like-slug]');
    if (like) return;  // opens the GitHub discussion in a new tab; cards refresh with the hourly counts
    const card = event.target.closest('.index-card');
    if (!card || event.target.closest('a, button')) return;
    location.hash = indexLink(card.dataset.slug);
  });
  $('index-detail').addEventListener('click', event => {
    const like = event.target.closest('[data-like-slug]');
    if (like) return;  // the link opens GitHub in a new tab; coming back refreshes the count
    if (event.target.closest('[data-live-refresh]')) { loadCounter(currentSlug, 'refreshing'); return; }
    if (event.target.closest('[data-back]')) { event.preventDefault(); history.pushState(null, '', location.pathname + location.search); route(); }
  });
  window.addEventListener('hashchange', route);
  window.addEventListener('popstate', route);

  Promise.all([
    load('data/indices.json', {indices: []}), load('data/likes.json', null), load('data/leaderboards.json', {weekly: [], monthly: []}),
  ]).then(([indexData, likeData, boardData]) => {
    catalog = {...indexData, indices: Array.isArray(indexData.indices) ? indexData.indices : []};
    likesLoaded = Boolean(likeData && typeof likeData === 'object' && likeData.indices);
    likes = {indices: {}, windows: {}, ...(likesLoaded ? likeData : {})};
    boards = {weekly: [], monthly: [], ...boardData};
    const total = catalog.indices.length, drifted = catalog.indices.filter(index => index.drifted).length;
    $('data-summary').textContent = `${total} published ${total === 1 ? 'index' : 'indices'} · rankings always recalculated from the latest scores${drifted ? ` · ${drifted} changed since publication` : ''}`;
    renderList(); renderHall(); route();
    document.body.dataset.ready = 'true';
  });
  window.AACommunity = {giscusReady};
})();
