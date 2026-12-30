import { trackEvent, UMAMI_EVENTS } from '../analytics';
import { getMadridNow } from '../filter';
import { COPY } from '../i18n';
import { escapeHtml } from '../text';
import type { Lang } from '../types';
import { isLiveUiVisible, normalizePlayerKey } from './sources';
import type { LiveContestSnapshot, LivePairingRow, LivePlayerRef, LiveStandingRow } from './types';

export interface LiveClientConfig {
  slug: string;
  dateStart: string;
  dateEnd: string;
  sections: Array<{ sectionKey: string; label: string; sourceUrl: string }>;
}

export type LiveTab = 'pairings' | 'results' | 'standings';

export interface PushAttribution {
  fromPush: boolean;
  pushEvent: 'round_pairings' | 'final_standings' | null;
  cleanSearch: string;
}

export function parsePushAttribution(search: string): PushAttribution {
  const params = new URLSearchParams(search);
  const fromPush = params.get('from') === 'push';
  const rawEvent = (params.get('push_event') || '').trim();
  const pushEvent =
    rawEvent === 'round_pairings' || rawEvent === 'final_standings' ? rawEvent : null;
  params.delete('push_event');
  if (fromPush) {
    params.delete('from');
  }
  const remaining = params.toString();
  return {
    fromPush,
    pushEvent,
    cleanSearch: remaining ? `?${remaining}` : '',
  };
}

interface PinnedPlayer {
  key: string;
  name: string;
}

interface LiveApiResponse {
  eligible: boolean;
  trackingOpen: boolean;
  sections: Array<{ sectionKey: string; label: string; provider: string; sourceUrl: string }>;
  sectionKey: string | null;
  sourceUrl: string | null;
  provider: string | null;
  snapshot: LiveContestSnapshot | null;
  lastCheckedAt: string | null;
  stale: boolean;
  error: string | null;
}

interface LiveConfigResponse {
  pushEnabled: boolean;
  vapidPublicKey: string | null;
}

interface LiveStatusResponse {
  active: boolean;
  manageToken: string | null;
  pinnedPlayerKey: string | null;
  pinnedPlayerName: string | null;
  lang: Lang | null;
}

const PIN_STORAGE_PREFIX = 'xake-live-pin:';
const REFRESH_CLIENT_COOLDOWN_MS = 10_000;

export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const cleaned = base64String.trim();
  const padding = '='.repeat((4 - (cleaned.length % 4)) % 4);
  const base64 = (cleaned + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isIosNonStandalone(userAgent: string, isStandalone: boolean): boolean {
  if (isStandalone) return false;
  return /iPad|iPhone|iPod/i.test(userAgent);
}

export function pickDefaultLiveTab(snapshot: LiveContestSnapshot | null): LiveTab {
  if (!snapshot || snapshot.currentRound === 0 || snapshot.isFinal) {
    return 'standings';
  }
  return 'pairings';
}

function keyMatches(candidate: string | null | undefined, normalizedPin: string): boolean {
  if (!normalizedPin || !candidate) return false;
  return normalizePlayerKey(candidate) === normalizedPin;
}

function findPairingForPlayer(
  rows: LivePairingRow[],
  normalizedPin: string,
): { row: LivePairingRow; side: 'white' | 'black' } | null {
  for (const row of rows) {
    if (keyMatches(row.whiteKey, normalizedPin) || keyMatches(row.whiteName, normalizedPin)) {
      return { row, side: 'white' };
    }
    if (
      !row.isBye &&
      (keyMatches(row.blackKey, normalizedPin) || keyMatches(row.blackName, normalizedPin))
    ) {
      return { row, side: 'black' };
    }
  }
  return null;
}

function findStandingForPlayer(
  rows: LiveStandingRow[],
  normalizedPin: string,
): LiveStandingRow | null {
  for (const row of rows) {
    if (keyMatches(row.playerKey, normalizedPin) || keyMatches(row.name, normalizedPin)) {
      return row;
    }
  }
  return null;
}

function findRosterPlayer(rows: LivePlayerRef[], normalizedPin: string): LivePlayerRef | null {
  for (const row of rows) {
    if (keyMatches(row.playerKey, normalizedPin) || keyMatches(row.name, normalizedPin)) {
      return row;
    }
  }
  return null;
}

export function findPinnedPlayerView(
  snapshot: LiveContestSnapshot,
  pinnedKey: string,
  lang: Lang,
): { name: string; points: string | null; pairingLine: string | null; rankLine: string | null } | null {
  const normKey = normalizePlayerKey(pinnedKey);
  if (!normKey) return null;

  const c = COPY[lang] || COPY.eu;
  const pairingMatch = findPairingForPlayer(snapshot.pairings, normKey);
  const standingMatch = findStandingForPlayer(snapshot.standings, normKey);
  const rosterMatch = findRosterPlayer(snapshot.players, normKey);

  if (!pairingMatch && !standingMatch && !rosterMatch) {
    return null;
  }

  let name = standingMatch?.name || rosterMatch?.name || '';
  let points: string | null = standingMatch?.points ?? null;
  let pairingLine: string | null = null;

  if (pairingMatch) {
    const { row, side } = pairingMatch;
    if (side === 'white') {
      name = row.whiteName;
      points = row.whitePoints || points;
    } else {
      name = row.blackName || name;
      points = row.blackPoints || points;
    }

    const roundPrefix = `R${snapshot.currentRound}`;
    if (row.isBye) {
      const byeRes = row.result ? ` (${row.result})` : '';
      pairingLine = `${roundPrefix} · ${c.liveByeLabel}${byeRes}`;
    } else {
      const colorLabel = side === 'white' ? c.liveWhiteLabel : c.liveBlackLabel;
      const oppName = side === 'white' ? row.blackName || '—' : row.whiteName;
      const oppPts = side === 'white' ? row.blackPoints : row.whitePoints;
      const oppPtsPart = oppPts ? ` (${oppPts})` : '';
      const resPart = row.result ? ` · ${row.result}` : '';
      pairingLine = `${roundPrefix} · ${c.liveBoardLabel} ${row.board} (${colorLabel}) vs ${oppName}${oppPtsPart}${resPart}`;
    }
  }

  let rankLine: string | null = null;
  if (standingMatch) {
    const tbPart = standingMatch.tiebreak
      ? ` · ${c.liveStandingsColTb} ${standingMatch.tiebreak}`
      : '';
    rankLine = `#${standingMatch.pos} · ${standingMatch.points} pt${tbPart}`;
  }

  return {
    name,
    points,
    pairingLine,
    rankLine,
  };
}

function renderPairingsTableHtml(
  rows: LivePairingRow[],
  normPin: string,
  tab: 'pairings' | 'results',
  lang: Lang,
): string {
  const c = COPY[lang] || COPY.eu;
  if (rows.length === 0) {
    return `<p class="live-empty">${escapeHtml(c.liveEmptyPairings)}</p>`;
  }

  const resHeading = tab === 'results' ? c.liveTabResults : '—';
  const bodyRows = rows
    .map((row) => {
      const whitePinned = keyMatches(row.whiteKey, normPin) || keyMatches(row.whiteName, normPin);
      const blackPinned =
        !row.isBye && (keyMatches(row.blackKey, normPin) || keyMatches(row.blackName, normPin));
      const rowClasses: string[] = [];
      if (whitePinned || blackPinned) rowClasses.push('is-pinned');
      if (row.isBye) rowClasses.push('is-bye');
      const trAttr = rowClasses.length > 0 ? ` class="${rowClasses.join(' ')}"` : '';

      const boardText = Number.isFinite(row.board) ? String(row.board) : escapeHtml(String(row.board));
      const whitePtsHtml = row.whitePoints
        ? ` <span class="live-pts">(${escapeHtml(row.whitePoints)})</span>`
        : '';
      const whiteCell = `<td class="live-col-player${whitePinned ? ' is-pinned-side' : ''}"><span class="live-player-name">${escapeHtml(row.whiteName)}</span>${whitePtsHtml}</td>`;

      const resText = row.result ? row.result : row.isBye ? c.liveByeLabel : 'vs';
      const resCell = `<td class="live-col-res">${escapeHtml(resText)}</td>`;

      let blackCell: string;
      if (row.isBye || !row.blackName) {
        blackCell = `<td class="live-col-player live-bye-cell">${escapeHtml(c.liveByeLabel)}</td>`;
      } else {
        const blackPtsHtml = row.blackPoints
          ? ` <span class="live-pts">(${escapeHtml(row.blackPoints)})</span>`
          : '';
        blackCell = `<td class="live-col-player${blackPinned ? ' is-pinned-side' : ''}"><span class="live-player-name">${escapeHtml(row.blackName)}</span>${blackPtsHtml}</td>`;
      }

      return `<tr${trAttr}><td class="live-col-board">${boardText}</td>${whiteCell}${resCell}${blackCell}</tr>`;
    })
    .join('');

  return `<div class="live-table-wrap"><table class="live-table live-pairings-table"><thead><tr><th class="live-col-board">#</th><th class="live-col-player">${escapeHtml(c.liveWhiteLabel)}</th><th class="live-col-res">${escapeHtml(resHeading)}</th><th class="live-col-player">${escapeHtml(c.liveBlackLabel)}</th></tr></thead><tbody>${bodyRows}</tbody></table></div>`;
}

function renderStandingsTableHtml(
  rows: LiveStandingRow[],
  normPin: string,
  lang: Lang,
): string {
  const c = COPY[lang] || COPY.eu;
  if (rows.length === 0) {
    return `<p class="live-empty">${escapeHtml(c.liveEmptyStandings)}</p>`;
  }

  const bodyRows = rows
    .map((row) => {
      const pinned = keyMatches(row.playerKey, normPin) || keyMatches(row.name, normPin);
      const trAttr = pinned ? ' class="is-pinned"' : '';
      const rankText = Number.isFinite(row.pos) ? String(row.pos) : escapeHtml(String(row.pos));
      const metaParts: string[] = [];
      if (row.elo !== null && Number.isFinite(row.elo)) {
        metaParts.push(escapeHtml(String(row.elo)));
      }
      if (row.club) {
        metaParts.push(escapeHtml(row.club));
      }
      const metaHtml =
        metaParts.length > 0 ? `<span class="live-player-meta">${metaParts.join(' · ')}</span>` : '';
      const tbText = row.tiebreak ? escapeHtml(row.tiebreak) : '—';

      return `<tr${trAttr}><td class="live-col-rank">${rankText}</td><td class="live-col-player"><span class="live-player-name">${escapeHtml(row.name)}</span>${metaHtml}</td><td class="live-col-pts">${escapeHtml(row.points)}</td><td class="live-col-tb">${tbText}</td></tr>`;
    })
    .join('');

  return `<div class="live-table-wrap"><table class="live-table live-standings-table"><thead><tr><th class="live-col-rank">${escapeHtml(c.liveStandingsColRank)}</th><th class="live-col-player">${escapeHtml(c.liveStandingsColPlayer)}</th><th class="live-col-pts">${escapeHtml(c.liveStandingsColPts)}</th><th class="live-col-tb">${escapeHtml(c.liveStandingsColTb)}</th></tr></thead><tbody>${bodyRows}</tbody></table></div>`;
}

export function renderLiveBodyHtml(
  snapshot: LiveContestSnapshot,
  tab: LiveTab,
  pinnedKey: string | null,
  lang: Lang,
): string {
  const normPin = pinnedKey ? normalizePlayerKey(pinnedKey) : '';
  if (tab === 'standings') {
    return renderStandingsTableHtml(snapshot.standings, normPin, lang);
  }
  const rows = tab === 'pairings' ? snapshot.pairings : snapshot.previousResults;
  return renderPairingsTableHtml(rows, normPin, tab, lang);
}

function pinStorageKey(slug: string, sectionKey: string): string {
  return `${PIN_STORAGE_PREFIX}${slug}:${sectionKey}`;
}

function readStoredPin(slug: string, sectionKey: string): PinnedPlayer | null {
  try {
    const raw = localStorage.getItem(pinStorageKey(slug, sectionKey));
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as { key?: unknown; name?: unknown };
      if (parsed && typeof parsed === 'object') {
        const name = typeof parsed.name === 'string' ? parsed.name.trim() : '';
        const keyRaw = typeof parsed.key === 'string' ? parsed.key.trim() : name;
        const key = normalizePlayerKey(keyRaw);
        if (key) {
          return { key, name: name || keyRaw };
        }
      }
      return null;
    } catch {
      const key = normalizePlayerKey(raw);
      return key ? { key, name: raw.trim() } : null;
    }
  } catch {
    return null;
  }
}

function writeStoredPin(slug: string, sectionKey: string, pin: PinnedPlayer | null): void {
  try {
    const storageKey = pinStorageKey(slug, sectionKey);
    if (!pin) {
      localStorage.removeItem(storageKey);
    } else {
      localStorage.setItem(storageKey, JSON.stringify({ key: pin.key, name: pin.name }));
    }
  } catch {
    // Ignore storage errors (private mode / quota)
  }
}

function sanitizeExternalHttpUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function formatUpdatedTimeMadrid(iso: string | null): string | null {
  if (!iso) return null;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Madrid',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(dt);
  } catch {
    return iso.slice(11, 16);
  }
}

function getPageLang(): Lang {
  return document.documentElement.lang === 'es' ? 'es' : 'eu';
}

function isStandaloneDisplay(): boolean {
  try {
    const matchStandalone =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(display-mode: standalone)').matches;
    const navStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
    return Boolean(matchStandalone || navStandalone);
  } catch {
    return false;
  }
}

function getDisplayMode(): 'standalone' | 'browser' {
  return isStandaloneDisplay() ? 'standalone' : 'browser';
}

function supportsBrowserWebPush(): boolean {
  return (
    typeof window !== 'undefined' &&
    'PushManager' in window &&
    'Notification' in window &&
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator
  );
}

async function getExistingPushSubscription(): Promise<PushSubscription | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    if (!reg || !reg.pushManager) return null;
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

async function waitForServiceWorkerReady(
  reg: ServiceWorkerRegistration,
  timeoutMs = 8000,
): Promise<ServiceWorkerRegistration> {
  if (reg.active) return reg;
  const candidate = reg.installing || reg.waiting;
  if (!candidate) {
    throw new Error('Service worker failed to install');
  }
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const done = (err?: Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      candidate.removeEventListener('statechange', onStateChange);
      if (err) reject(err);
      else resolve();
    };
    const onStateChange = () => {
      if (candidate.state === 'activated') done();
      else if (candidate.state === 'redundant') done(new Error('Service worker became redundant'));
    };
    const timer = window.setTimeout(() => done(new Error('Service worker activation timeout')), timeoutMs);
    candidate.addEventListener('statechange', onStateChange);
    onStateChange();
  });
  return reg;
}

export function initLiveTracker(config: LiveClientConfig): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  if (!config.sections || config.sections.length === 0) return;

  const root = document.getElementById('live');
  if (!root) return;

  const mNow = getMadridNow();
  if (!isLiveUiVisible({ date_start: config.dateStart, date_end: config.dateEnd }, mNow.dateISO)) {
    return;
  }

  root.classList.remove('hidden');

  const pushAttr = parsePushAttribution(window.location.search);
  const initialHashIsLive = window.location.hash === '#live';
  const params = new URLSearchParams(window.location.search);
  const initialSectionParam = (params.get('section') || '').trim();
  const initialSection =
    config.sections.find((s) => s.sectionKey === initialSectionParam) || config.sections[0];

  let activeSectionKey = initialSection.sectionKey;
  let activeSourceUrl = initialSection.sourceUrl;
  let pushEnabled = false;
  let vapidPublicKey: string | null = null;
  let trackingOpen = false;
  let iosHintTracked = false;
  let snapshot: LiveContestSnapshot | null = null;
  let lastCheckedAt: string | null = null;
  let stale = false;
  let loadError: string | null = null;
  let isLoading = true;
  let isSubscribed = false;
  let isPushBusy = false;
  let manageToken: string | null = null;
  let activeTab: LiveTab = 'standings';
  let userPickedTab = false;
  let activePin: PinnedPlayer | null = readStoredPin(config.slug, activeSectionKey);
  let pinDirtySinceLoad = false;
  let sectionSeq = 0;
  let snapshotSeq = 0;
  let watchStateSeq = 0;
  let lastLoadStartedAtMs = 0;
  let refreshCooldownUntil = 0;
  let refreshCooldownTimer: number | null = null;

  const headingEl = root.querySelector<HTMLElement>('#live-card-heading');
  const updatedEl = root.querySelector<HTMLElement>('#live-updated-text');
  const refreshBtn = root.querySelector<HTMLButtonElement>('#live-refresh-btn');
  const externalLink = root.querySelector<HTMLAnchorElement>('#live-external-link');
  const sectionsWrap = root.querySelector<HTMLElement>('#live-sections');
  const pushRow = root.querySelector<HTMLElement>('#live-push-row');
  const pushBtn = root.querySelector<HTMLButtonElement>('#live-push-btn');
  const pushHintEl = root.querySelector<HTMLElement>('#live-push-hint');
  const privacyEl = root.querySelector<HTMLElement>('#live-push-privacy');
  const privacyTextEl = root.querySelector<HTMLElement>('#live-push-privacy-text');
  const privacyLinkEl = root.querySelector<HTMLAnchorElement>('#live-push-privacy-link');
  const pinWrap = root.querySelector<HTMLElement>('#live-pin-wrap');
  const pinLabelEl = root.querySelector<HTMLLabelElement>('#live-pin-label');
  const pinInput = root.querySelector<HTMLInputElement>('#live-pin-input');
  const pinClearBtn = root.querySelector<HTMLButtonElement>('#live-pin-clear');
  const pinDatalist = root.querySelector<HTMLDataListElement>('#live-players-list');
  const pinnedSummaryEl = root.querySelector<HTMLElement>('#live-pinned-summary');
  const statusBannerEl = root.querySelector<HTMLElement>('#live-status-banner');
  const tabsWrap = root.querySelector<HTMLElement>('#live-tabs');
  const bodyEl = root.querySelector<HTMLElement>('#live-body');

  const tabPairingsBtn = root.querySelector<HTMLButtonElement>('#live-tab-pairings');
  const tabResultsBtn = root.querySelector<HTMLButtonElement>('#live-tab-results');
  const tabStandingsBtn = root.querySelector<HTMLButtonElement>('#live-tab-standings');

  function getTabButton(tab: LiveTab): HTMLButtonElement | null {
    if (tab === 'pairings') return tabPairingsBtn;
    if (tab === 'results') return tabResultsBtn;
    return tabStandingsBtn;
  }

  function renderSections(): void {
    if (!sectionsWrap) return;
    if (config.sections.length < 2) {
      sectionsWrap.classList.add('hidden');
      sectionsWrap.replaceChildren();
      return;
    }
    sectionsWrap.classList.remove('hidden');
    sectionsWrap.replaceChildren();
    for (const sec of config.sections) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isActive = sec.sectionKey === activeSectionKey;
      btn.className = `live-section-pill${isActive ? ' is-active' : ''}`;
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      btn.textContent = sec.label;
      btn.addEventListener('click', () => {
        if (sec.sectionKey === activeSectionKey) return;
        switchSection(sec.sectionKey, sec.sourceUrl);
      });
      sectionsWrap.appendChild(btn);
    }
  }

  function renderRefreshState(lang: Lang): void {
    if (!refreshBtn) return;
    const c = COPY[lang] || COPY.eu;
    const coolingDown = Date.now() < refreshCooldownUntil;
    refreshBtn.disabled = isLoading || coolingDown;
    const label = isLoading ? c.liveRefreshing : c.liveRefreshBtn;
    refreshBtn.setAttribute('aria-label', label);
    refreshBtn.title = label;
    const labelEl = refreshBtn.querySelector<HTMLElement>('.live-refresh-label');
    if (labelEl) {
      labelEl.textContent = label;
    }
  }

  function renderPushControls(lang: Lang): void {
    const c = COPY[lang] || COPY.eu;
    const iosNonStandalone = isIosNonStandalone(navigator.userAgent, isStandaloneDisplay());
    const pushSupported = supportsBrowserWebPush();
    const permissionDenied =
      pushSupported && !iosNonStandalone && Notification.permission === 'denied' && !isSubscribed;

    if (!pushEnabled || !trackingOpen) {
      pushBtn?.classList.add('hidden');
      pushHintEl?.classList.add('hidden');
      privacyEl?.classList.add('hidden');
      if (pushRow) pushRow.classList.toggle('no-push', true);
      return;
    }

    if (pushRow) pushRow.classList.toggle('no-push', false);

    if (privacyTextEl) privacyTextEl.textContent = c.livePushPrivacyNote;
    if (privacyLinkEl) privacyLinkEl.textContent = c.privacyLink;

    if (iosNonStandalone) {
      if (!iosHintTracked) {
        iosHintTracked = true;
        trackEvent(UMAMI_EVENTS.LIVE_PUSH_BLOCKED, {
          slug: config.slug,
          section: activeSectionKey,
          reason: 'ios_install_required',
          display_mode: 'browser',
          lang,
        });
      }
      pushBtn?.classList.add('hidden');
      if (pushHintEl) {
        pushHintEl.textContent = c.livePushIosHint;
        pushHintEl.classList.remove('hidden');
      }
      privacyEl?.classList.remove('hidden');
      return;
    }

    if (!pushSupported) {
      pushBtn?.classList.add('hidden');
      pushHintEl?.classList.add('hidden');
      privacyEl?.classList.add('hidden');
      if (pushRow) pushRow.classList.toggle('no-push', true);
      return;
    }

    if (permissionDenied) {
      pushBtn?.classList.add('hidden');
      if (pushHintEl) {
        pushHintEl.textContent = c.livePushDeniedHint;
        pushHintEl.classList.remove('hidden');
      }
      privacyEl?.classList.remove('hidden');
      return;
    }

    pushHintEl?.classList.add('hidden');
    if (pushBtn) {
      pushBtn.classList.remove('hidden');
      pushBtn.disabled = isPushBusy;
      pushBtn.setAttribute('aria-pressed', isSubscribed ? 'true' : 'false');
      pushBtn.classList.toggle('is-subscribed', isSubscribed);
      const labelEl = pushBtn.querySelector<HTMLElement>('.live-push-label');
      const text = isSubscribed ? c.liveFollowingBtn : c.liveFollowBtn;
      if (labelEl) {
        labelEl.textContent = text;
      } else {
        pushBtn.textContent = text;
      }
    }
    privacyEl?.classList.remove('hidden');
  }

  function renderPlayersDatalist(): void {
    if (!pinDatalist) return;
    pinDatalist.replaceChildren();
    const players = snapshot?.players ?? [];
    for (const p of players) {
      const option = document.createElement('option');
      option.value = p.name;
      pinDatalist.appendChild(option);
    }
  }

  function renderPinControls(lang: Lang): void {
    const c = COPY[lang] || COPY.eu;
    const hasPlayers = Boolean(snapshot && snapshot.players.length > 0);
    if (pinWrap) {
      pinWrap.classList.toggle('hidden', !hasPlayers && !activePin);
    }
    if (pinLabelEl) pinLabelEl.textContent = c.livePinLabel;
    if (pinInput) {
      pinInput.placeholder = c.livePinPlaceholder;
      if (document.activeElement !== pinInput) {
        pinInput.value = activePin?.name ?? '';
      }
    }
    if (pinClearBtn) {
      pinClearBtn.textContent = c.livePinClear;
      pinClearBtn.classList.toggle('hidden', !activePin);
    }
  }

  function renderPinnedSummary(lang: Lang): void {
    if (!pinnedSummaryEl) return;
    const c = COPY[lang] || COPY.eu;
    if (!snapshot || !activePin) {
      pinnedSummaryEl.classList.add('hidden');
      pinnedSummaryEl.replaceChildren();
      return;
    }

    const view = findPinnedPlayerView(snapshot, activePin.key, lang);
    if (!view) {
      pinnedSummaryEl.classList.add('hidden');
      pinnedSummaryEl.replaceChildren();
      return;
    }

    pinnedSummaryEl.classList.remove('hidden');
    pinnedSummaryEl.replaceChildren();

    const head = document.createElement('div');
    head.className = 'live-pinned-head';

    const tag = document.createElement('span');
    tag.className = 'live-pinned-tag';
    tag.textContent = `★ ${c.livePinnedTag}:`;
    head.appendChild(tag);

    const nameEl = document.createElement('strong');
    nameEl.className = 'live-pinned-name';
    nameEl.textContent = view.name;
    head.appendChild(nameEl);

    if (view.points) {
      const ptsEl = document.createElement('span');
      ptsEl.className = 'live-pinned-pts';
      ptsEl.textContent = `(${view.points} pt)`;
      head.appendChild(ptsEl);
    }

    pinnedSummaryEl.appendChild(head);

    if (view.pairingLine) {
      const line = document.createElement('p');
      line.className = 'live-pinned-line';
      line.textContent = view.pairingLine;
      pinnedSummaryEl.appendChild(line);
    }
    if (view.rankLine) {
      const line = document.createElement('p');
      line.className = 'live-pinned-line';
      line.textContent = view.rankLine;
      pinnedSummaryEl.appendChild(line);
    }
  }

  function renderStatusBanner(lang: Lang): void {
    if (!statusBannerEl) return;
    const c = COPY[lang] || COPY.eu;
    if (loadError && !snapshot) {
      statusBannerEl.className = 'live-banner is-error';
      statusBannerEl.textContent = c.liveErrorFallback;
      return;
    }
    if (stale && snapshot) {
      statusBannerEl.className = 'live-banner is-info';
      statusBannerEl.textContent = c.liveStaleNote;
      return;
    }
    statusBannerEl.className = 'live-banner hidden';
    statusBannerEl.textContent = '';
  }

  function renderTabsAndBody(lang: Lang): void {
    const c = COPY[lang] || COPY.eu;
    if (!snapshot) {
      tabsWrap?.classList.add('hidden');
      if (bodyEl) {
        bodyEl.replaceChildren();
        if (isLoading) {
          const loadingP = document.createElement('p');
          loadingP.className = 'live-empty';
          loadingP.textContent = c.liveRefreshing;
          bodyEl.appendChild(loadingP);
        }
      }
      return;
    }

    const hasResultsTab = snapshot.previousRound !== null;
    if (activeTab === 'results' && !hasResultsTab) {
      activeTab = pickDefaultLiveTab(snapshot);
    }

    tabsWrap?.classList.remove('hidden');

    if (tabPairingsBtn) {
      tabPairingsBtn.textContent =
        snapshot.currentRound > 0
          ? `${c.liveTabPairings} R${snapshot.currentRound}`
          : c.liveTabPairings;
      tabPairingsBtn.classList.toggle('hidden', snapshot.currentRound === 0);
    }
    if (tabResultsBtn) {
      tabResultsBtn.textContent =
        snapshot.previousRound !== null
          ? `${c.liveTabResults} R${snapshot.previousRound}`
          : c.liveTabResults;
      tabResultsBtn.classList.toggle('hidden', !hasResultsTab);
    }
    if (tabStandingsBtn) {
      tabStandingsBtn.textContent = c.liveTabStandings;
    }

    const tabs: LiveTab[] = ['pairings', 'results', 'standings'];
    for (const tab of tabs) {
      const btn = getTabButton(tab);
      if (!btn) continue;
      const selected = tab === activeTab;
      btn.setAttribute('aria-selected', selected ? 'true' : 'false');
      btn.classList.toggle('is-active', selected);
    }

    if (bodyEl) {
      bodyEl.innerHTML = renderLiveBodyHtml(snapshot, activeTab, activePin?.key ?? null, lang);
    }
  }

  function renderAll(): void {
    const lang = getPageLang();
    const c = COPY[lang] || COPY.eu;
    if (headingEl) headingEl.textContent = c.liveCardHeading;

    if (updatedEl) {
      const formatted = formatUpdatedTimeMadrid(lastCheckedAt);
      if (formatted) {
        updatedEl.textContent = `${c.liveUpdatedAt} ${formatted}`;
        updatedEl.classList.remove('hidden');
      } else {
        updatedEl.textContent = '';
        updatedEl.classList.add('hidden');
      }
    }

    if (externalLink) {
      const safeUrl = sanitizeExternalHttpUrl(activeSourceUrl);
      if (safeUrl) {
        externalLink.href = safeUrl;
        externalLink.title = c.liveExternalLink;
        externalLink.setAttribute('aria-label', c.liveExternalLink);
        externalLink.classList.remove('hidden');
      } else {
        externalLink.classList.add('hidden');
      }
    }

    renderSections();
    renderRefreshState(lang);
    renderPushControls(lang);
    renderPinControls(lang);
    renderPinnedSummary(lang);
    renderStatusBanner(lang);
    renderTabsAndBody(lang);
  }

  async function syncPinToServer(pin: PinnedPlayer | null, targetSectionSeq = sectionSeq): Promise<void> {
    const token = manageToken;
    if (!token) return;
    try {
      const res = await fetch('/api/live/push/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          manageToken: token,
          lang: getPageLang(),
          pinnedPlayerKey: pin?.key ?? null,
          pinnedPlayerName: pin?.name ?? null,
        }),
      });
      if ((res.status === 404 || res.status === 409) && targetSectionSeq === sectionSeq) {
        isSubscribed = false;
        manageToken = null;
        if (res.status === 409) trackingOpen = false;
        renderPushControls(getPageLang());
      }
    } catch {
      // Keep local pin intact even if sync temporarily fails
    }
  }

  async function syncLangToServer(): Promise<void> {
    const token = manageToken;
    const targetSectionSeq = sectionSeq;
    if (!token) return;
    try {
      const res = await fetch('/api/live/push/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          manageToken: token,
          lang: getPageLang(),
        }),
      });
      if ((res.status === 404 || res.status === 409) && targetSectionSeq === sectionSeq) {
        isSubscribed = false;
        manageToken = null;
        if (res.status === 409) trackingOpen = false;
        renderPushControls(getPageLang());
      }
    } catch {
      // Ignore transient network errors
    }
  }

  function applyPin(pin: PinnedPlayer | null, emitEvent = true): void {
    activePin = pin;
    pinDirtySinceLoad = true;
    writeStoredPin(config.slug, activeSectionKey, pin);
    if (pinInput && document.activeElement !== pinInput) {
      pinInput.value = pin?.name ?? '';
    }
    renderPinControls(getPageLang());
    renderPinnedSummary(getPageLang());
    renderTabsAndBody(getPageLang());
    if (emitEvent) {
      trackEvent(UMAMI_EVENTS.LIVE_PIN_TOGGLE, {
        slug: config.slug,
        section: activeSectionKey,
        has_pin: Boolean(pin),
        lang: getPageLang(),
      });
    }
    void syncPinToServer(pin);
  }

  function resolvePinFromInput(rawValue: string): PinnedPlayer | null {
    const trimmed = rawValue.trim();
    if (!trimmed) return null;
    const norm = normalizePlayerKey(trimmed);
    if (!norm) return null;
    const match = snapshot?.players.find(
      (p) => normalizePlayerKey(p.playerKey || p.name) === norm,
    );
    if (match) {
      return { key: normalizePlayerKey(match.playerKey || match.name), name: match.name };
    }
    return { key: norm, name: trimmed };
  }

  async function loadConfig(): Promise<void> {
    try {
      const res = await fetch('/api/live/config', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as LiveConfigResponse;
      pushEnabled = Boolean(data.pushEnabled && data.vapidPublicKey);
      vapidPublicKey = pushEnabled ? data.vapidPublicKey : null;
      renderPushControls(getPageLang());
    } catch {
      pushEnabled = false;
      vapidPublicKey = null;
      renderPushControls(getPageLang());
    }
  }

  async function checkExistingWatchStatus(sectionKey: string, seq: number, wSeq: number): Promise<void> {
    const sub = await getExistingPushSubscription();
    if (!sub || seq !== sectionSeq || wSeq !== watchStateSeq) return;
    try {
      const res = await fetch('/api/live/push/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpoint: sub.endpoint,
          slug: config.slug,
          sectionKey,
        }),
      });
      if (!res.ok || seq !== sectionSeq || wSeq !== watchStateSeq) return;
      const status = (await res.json()) as LiveStatusResponse;
      if (seq !== sectionSeq || wSeq !== watchStateSeq) return;
      if (status.active && status.manageToken) {
        isSubscribed = true;
        manageToken = status.manageToken;
        if (pinDirtySinceLoad) {
          void syncPinToServer(activePin, seq);
        } else if (status.pinnedPlayerKey || status.pinnedPlayerName) {
          const restored: PinnedPlayer = {
            key: normalizePlayerKey(status.pinnedPlayerKey || status.pinnedPlayerName || ''),
            name: status.pinnedPlayerName || status.pinnedPlayerKey || '',
          };
          if (restored.key) {
            activePin = restored;
            writeStoredPin(config.slug, sectionKey, restored);
          }
        }
      } else {
        isSubscribed = false;
        manageToken = null;
      }
      renderAll();
    } catch {
      // Non-fatal: user can still view live data and subscribe manually
    }
  }

  async function loadSnapshot(forceRefresh = false, reqSnapSeq = ++snapshotSeq): Promise<void> {
    isLoading = true;
    lastLoadStartedAtMs = Date.now();
    loadError = null;
    renderRefreshState(getPageLang());
    renderTabsAndBody(getPageLang());

    const reqSectionKey = activeSectionKey;
    const qs = new URLSearchParams({ section: reqSectionKey });
    if (forceRefresh) qs.set('refresh', '1');

    try {
      const res = await fetch(
        `/api/live/tournaments/${encodeURIComponent(config.slug)}?${qs.toString()}`,
        { cache: 'no-store' },
      );
      if (reqSnapSeq !== snapshotSeq) return;
      if (!res.ok) {
        loadError = `HTTP ${res.status}`;
        isLoading = false;
        renderAll();
        return;
      }
      const data = (await res.json()) as LiveApiResponse;
      if (reqSnapSeq !== snapshotSeq) return;
      trackingOpen = Boolean(data.trackingOpen);
      if (data.sourceUrl) activeSourceUrl = data.sourceUrl;
      snapshot = data.snapshot;
      lastCheckedAt = data.lastCheckedAt;
      stale = Boolean(data.stale);
      loadError = data.error;
      if (!userPickedTab) {
        activeTab = pickDefaultLiveTab(snapshot);
      }
      renderPlayersDatalist();
      isLoading = false;
      renderAll();
    } catch {
      if (reqSnapSeq !== snapshotSeq) return;
      loadError = 'network';
      isLoading = false;
      renderAll();
    }
  }

  function switchSection(nextKey: string, nextSourceUrl: string): void {
    const prevKey = activeSectionKey;
    activeSectionKey = nextKey;
    activeSourceUrl = nextSourceUrl;
    trackingOpen = false;
    isSubscribed = false;
    isPushBusy = false;
    manageToken = null;
    userPickedTab = false;
    pinDirtySinceLoad = false;
    snapshot = null;
    lastCheckedAt = null;
    stale = false;
    loadError = null;
    refreshCooldownUntil = 0;
    if (refreshCooldownTimer !== null) {
      window.clearTimeout(refreshCooldownTimer);
      refreshCooldownTimer = null;
    }
    activePin = readStoredPin(config.slug, nextKey);
    renderPlayersDatalist();

    try {
      const nextParams = new URLSearchParams(window.location.search);
      nextParams.delete('push_event');
      if (nextParams.get('from') === 'push') {
        nextParams.delete('from');
      }
      nextParams.set('section', nextKey);
      const queryStr = nextParams.toString();
      const hash = window.location.hash || '#live';
      window.history.replaceState(null, '', `${window.location.pathname}?${queryStr}${hash}`);
    } catch {
      // Ignore history API errors
    }

    const nextSectionSeq = ++sectionSeq;
    const nextSnapSeq = ++snapshotSeq;
    const nextWatchSeq = ++watchStateSeq;
    renderAll();
    trackEvent(UMAMI_EVENTS.LIVE_SECTION_SWITCH, {
      slug: config.slug,
      from: prevKey,
      to: nextKey,
      lang: getPageLang(),
    });
    void loadSnapshot(false, nextSnapSeq);
    void checkExistingWatchStatus(nextKey, nextSectionSeq, nextWatchSeq);
  }

  async function handlePushToggle(): Promise<void> {
    if (isPushBusy || !pushEnabled || !vapidPublicKey || !trackingOpen) return;
    if (!supportsBrowserWebPush()) return;

    const targetSectionKey = activeSectionKey;
    const targetSectionSeq = sectionSeq;
    const targetPin = activePin;
    const wasSubscribed = isSubscribed;
    const currentManageToken = manageToken;
    watchStateSeq += 1;

    isPushBusy = true;
    renderPushControls(getPageLang());
    try {
      if (wasSubscribed) {
        const existingSub = currentManageToken ? null : await getExistingPushSubscription();
        if (targetSectionSeq !== sectionSeq) return;
        const body = currentManageToken
          ? { manageToken: currentManageToken }
          : existingSub
            ? { endpoint: existingSub.endpoint, slug: config.slug, sectionKey: targetSectionKey }
            : null;
        if (!body) {
          isSubscribed = false;
          manageToken = null;
          return;
        }
        const res = await fetch('/api/live/push/unsubscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (targetSectionSeq !== sectionSeq) return;
        if (res.ok || res.status === 404) {
          isSubscribed = false;
          manageToken = null;
          trackEvent(UMAMI_EVENTS.LIVE_PUSH_UNSUBSCRIBE, {
            slug: config.slug,
            section: targetSectionKey,
            has_pin: Boolean(activePin),
            display_mode: getDisplayMode(),
            lang: getPageLang(),
          });
        }
        return;
      }

      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        if (targetSectionSeq === sectionSeq) {
          trackEvent(UMAMI_EVENTS.LIVE_PUSH_BLOCKED, {
            slug: config.slug,
            section: targetSectionKey,
            reason: perm === 'denied' ? 'permission_denied' : 'permission_dismissed',
            display_mode: getDisplayMode(),
            lang: getPageLang(),
          });
        }
        return;
      }
      if (targetSectionSeq !== sectionSeq) {
        return;
      }

      let reg = await navigator.serviceWorker.getRegistration('/');
      if (!reg) {
        reg = await navigator.serviceWorker.register('/sw.js');
      }
      reg = await waitForServiceWorkerReady(reg);
      if (targetSectionSeq !== sectionSeq) return;

      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidPublicKey) as BufferSource,
        });
      }
      if (targetSectionSeq !== sectionSeq) return;

      const subJson = sub.toJSON();
      if (!subJson.endpoint || !subJson.keys?.p256dh || !subJson.keys?.auth) {
        trackEvent(UMAMI_EVENTS.LIVE_PUSH_BLOCKED, {
          slug: config.slug,
          section: targetSectionKey,
          reason: 'subscribe_error',
          display_mode: getDisplayMode(),
          lang: getPageLang(),
        });
        return;
      }

      const res = await fetch('/api/live/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpoint: subJson.endpoint,
          keys: {
            p256dh: subJson.keys.p256dh,
            auth: subJson.keys.auth,
          },
          slug: config.slug,
          sectionKey: targetSectionKey,
          lang: getPageLang(),
          pinnedPlayerKey: targetPin?.key ?? null,
          pinnedPlayerName: targetPin?.name ?? null,
        }),
      });
      if (targetSectionSeq !== sectionSeq) return;

      if (res.status === 409) {
        trackingOpen = false;
        isSubscribed = false;
        manageToken = null;
        trackEvent(UMAMI_EVENTS.LIVE_PUSH_BLOCKED, {
          slug: config.slug,
          section: targetSectionKey,
          reason: 'tracking_closed',
          display_mode: getDisplayMode(),
          lang: getPageLang(),
        });
        return;
      }
      if (!res.ok) {
        trackEvent(UMAMI_EVENTS.LIVE_PUSH_BLOCKED, {
          slug: config.slug,
          section: targetSectionKey,
          reason: 'subscribe_error',
          display_mode: getDisplayMode(),
          lang: getPageLang(),
        });
        return;
      }

      const data = (await res.json()) as { ok?: boolean; manageToken?: string };
      if (targetSectionSeq !== sectionSeq) return;
      if (data.ok && data.manageToken) {
        isSubscribed = true;
        manageToken = data.manageToken;
        if (activePin?.key !== targetPin?.key) {
          void syncPinToServer(activePin, targetSectionSeq);
        }
        trackEvent(UMAMI_EVENTS.LIVE_PUSH_SUBSCRIBE, {
          slug: config.slug,
          section: targetSectionKey,
          has_pin: Boolean(activePin),
          display_mode: getDisplayMode(),
          lang: getPageLang(),
        });
      } else {
        trackEvent(UMAMI_EVENTS.LIVE_PUSH_BLOCKED, {
          slug: config.slug,
          section: targetSectionKey,
          reason: 'subscribe_error',
          display_mode: getDisplayMode(),
          lang: getPageLang(),
        });
      }
    } catch {
      if (!wasSubscribed && targetSectionSeq === sectionSeq) {
        trackEvent(UMAMI_EVENTS.LIVE_PUSH_BLOCKED, {
          slug: config.slug,
          section: targetSectionKey,
          reason: 'subscribe_error',
          display_mode: getDisplayMode(),
          lang: getPageLang(),
        });
      }
      // Keep UI responsive without leaking subscription internals
    } finally {
      if (targetSectionSeq === sectionSeq) {
        isPushBusy = false;
        renderPushControls(getPageLang());
      }
    }
  }

  refreshBtn?.addEventListener('click', () => {
    if (Date.now() < refreshCooldownUntil || isLoading) return;
    refreshCooldownUntil = Date.now() + REFRESH_CLIENT_COOLDOWN_MS;
    if (refreshCooldownTimer !== null) {
      window.clearTimeout(refreshCooldownTimer);
    }
    refreshCooldownTimer = window.setTimeout(() => {
      refreshCooldownTimer = null;
      refreshCooldownUntil = 0;
      renderRefreshState(getPageLang());
    }, REFRESH_CLIENT_COOLDOWN_MS);
    trackEvent(UMAMI_EVENTS.LIVE_REFRESH, {
      slug: config.slug,
      section: activeSectionKey,
      tab: activeTab,
      lang: getPageLang(),
    });
    void loadSnapshot(true, ++snapshotSeq);
  });

  pushBtn?.addEventListener('click', () => {
    void handlePushToggle();
  });

  pinInput?.addEventListener('input', () => {
    const val = pinInput.value.trim();
    if (!val && activePin) {
      applyPin(null);
      return;
    }
    const norm = normalizePlayerKey(val);
    if (!norm) return;
    const exactRosterMatch = snapshot?.players.find(
      (p) => normalizePlayerKey(p.playerKey || p.name) === norm,
    );
    if (exactRosterMatch) {
      const nextPin = {
        key: normalizePlayerKey(exactRosterMatch.playerKey || exactRosterMatch.name),
        name: exactRosterMatch.name,
      };
      if (activePin?.key !== nextPin.key) {
        applyPin(nextPin);
      }
    }
  });

  pinInput?.addEventListener('change', () => {
    const nextPin = resolvePinFromInput(pinInput.value);
    if (nextPin?.key !== activePin?.key) {
      applyPin(nextPin);
    } else if (nextPin && pinInput.value !== nextPin.name) {
      pinInput.value = nextPin.name;
    }
  });

  pinClearBtn?.addEventListener('click', () => {
    applyPin(null);
    pinInput?.focus();
  });

  const tabBindings: Array<[HTMLButtonElement | null, LiveTab]> = [
    [tabPairingsBtn, 'pairings'],
    [tabResultsBtn, 'results'],
    [tabStandingsBtn, 'standings'],
  ];
  for (const [btn, tab] of tabBindings) {
    btn?.addEventListener('click', () => {
      if (tab === activeTab) return;
      userPickedTab = true;
      activeTab = tab;
      renderTabsAndBody(getPageLang());
      trackEvent(UMAMI_EVENTS.LIVE_TAB_SWITCH, {
        slug: config.slug,
        section: activeSectionKey,
        tab,
        lang: getPageLang(),
      });
    });
  }

  window.addEventListener('xake:langchange', () => {
    renderAll();
    void syncLangToServer();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !isLoading && Date.now() - lastLoadStartedAtMs >= 30_000) {
      void loadSnapshot(false);
    }
  });

  renderAll();
  trackEvent(UMAMI_EVENTS.LIVE_VIEW_OPEN, {
    slug: config.slug,
    section: activeSectionKey,
    has_pin: Boolean(activePin),
    from_hash: initialHashIsLive,
    from_push: pushAttr.fromPush,
    display_mode: getDisplayMode(),
    lang: getPageLang(),
  });
  if (pushAttr.fromPush) {
    trackEvent(UMAMI_EVENTS.LIVE_PUSH_OPEN, {
      slug: config.slug,
      section: activeSectionKey,
      push_event: pushAttr.pushEvent,
      has_pin: Boolean(activePin),
      display_mode: getDisplayMode(),
      lang: getPageLang(),
    });
    try {
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${pushAttr.cleanSearch}${window.location.hash}`,
      );
    } catch {
      // Ignore history API errors
    }
  }

  const initialSectionSeq = ++sectionSeq;
  const initialSnapSeq = ++snapshotSeq;
  const initialWatchSeq = ++watchStateSeq;
  void loadConfig();
  void loadSnapshot(false, initialSnapSeq);
  void checkExistingWatchStatus(activeSectionKey, initialSectionSeq, initialWatchSeq);
}
