/*
 * What the station says is on air: a song, an ad break, a presenter or a jingle.
 *
 * It only knows what the broadcaster writes in the stream; the audio itself is never analysed, so a
 * station that keeps the last song's title through its ads still shows that song.
 *
 * Mirrors AirState.kt (AirClassifier, AirTracker): change both. The shared cases are in
 * app/src/test/resources/air-titles.json; run: node tools/air-state.test.cjs
 */
(function (root) {
  'use strict';

  const LABELS = { SONG: null, AD_BREAK: 'AD Break', TALKING: 'Talking', JINGLE: null, ON_AIR: 'On Air' };

  const BREAK_END = /\bspot\s*block\s*end\b|\b(?:stop|end)\s*ad\s*-?\s*break/i;
  // Automation wording no song uses: trusted anywhere in the title
  const AD_ANYWHERE = /\bspot\s*block\b|\badbreak|\badwtag|\bwill\s+continue\b.*\bafter\s+this\s+break\b|פרסומות/i;
  // Wording a song could use too: trusted only when no other artist is named
  const AD_ALONE = /^(?:start\s*)?ad\s*-?\s*breaks?\b|^commercials?(?:\s+break)?\b|^advert(?:s|isements?|ising)?\b|^ads?\s*\d*$|\b(?:tv|radio|streaming)\s+ad\b|\bpromos?\d*\b/i;
  const TALK_ANYWHERE = /\bvoice\s*-?track|\bVT\s+(?:for|-)\s|\bmaster\s+log\b/i;
  const TALK_ALONE = /^(?:the\s+)?(?:(?:latest|local|world|national|sky|bbc|irn|hourly)\s+)?(?:news|weather|traffic|travel|sports?)(?:\s+(?:and|&)\s+(?:news|weather|traffic|travel|sports?))*(?:\s+(?:update|bulletin|report|headlines|break|desk|at\s.*|on\s+the\s+hour|bed))?$|^(?:talk(?:ing)?|interview|phone-?in)$|^(?:חדשות|מהדורת חדשות|מזג האוויר|מזג אוויר|תנועה)/i;
  const JINGLE = /\bliners?[a-z]?\b|\bsweep(?:er)?s?\b|\bjingle\b(?!\s*(?:bell|ball))|\bpre-?set\b|\brejoin\b|\bstation\s*id\b|\bbumper\b/i;
  const PROMO = /\bpromos?\d*\b/i;
  const WEATHER_TRAFFIC = /\b(?:news|weather|traffic)\b/i;
  const URL_ONLY = /^(?:https?:\/\/|www\.)\S+$/i;
  const SITE_NAME = /^[\w-]+\.(?:com|org|net|fm|online|radio|co\.uk)$/i;
  const STATION_WORD = /\d|fm\b|radio|\.[a-z]{2,}$/i;
  const LONG_SPEECH_SEC = 20;

  const squash = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const field = (raw, key) => {
    const m = new RegExp('\\b' + key + '\\s*=\\s*"([^"]*)"', 'i').exec(raw);
    return m ? m[1].trim() : null;
  };

  /** song_spot="T": the station's automation marks this as not a song; the rest says what it is. */
  function classifyMarkedSpot(raw) {
    const text = field(raw, 'text') || '';
    const len = /\blength\s*=\s*"(\d+):(\d+):(\d+)/i.exec(raw);
    const seconds = len ? Number(len[1]) * 3600 + Number(len[2]) * 60 + Number(len[3]) : 0;
    const spotId = Number(field(raw, 'spotInstanceId')) || 0;
    if (WEATHER_TRAFFIC.test(text)) return 'TALKING';
    if (spotId > 0 || PROMO.test(text)) return 'AD_BREAK';
    if (JINGLE.test(text)) return 'JINGLE';
    if (TALK_ANYWHERE.test(text) || seconds >= LONG_SPEECH_SEC) return 'TALKING';
    return 'JINGLE';
  }

  /**
   * @param raw the title exactly as broadcast
   * @param cleaned the same title after cleanStreamTitle: '' when nothing song-like is left
   */
  function classify(raw, cleaned, stationName) {
    raw = String(raw || '');
    cleaned = String(cleaned || '');
    const type = /\bType\s*=\s*([A-Z]{3})\b/i.exec(raw);
    switch (type && type[1].toUpperCase()) {
      case 'COM': case 'PSA': case 'PRO': return 'AD_BREAK';
      case 'KVT': case 'NWS': return 'TALKING';
      case 'LIN': case 'JNG': case 'SWE': case 'KID': case 'KPS': return 'JINGLE';
    }
    if (BREAK_END.test(raw)) return 'ON_AIR';
    if (/\bsong_spot\s*=\s*"T"/i.test(raw)) return classifyMarkedSpot(raw);
    if (AD_ANYWHERE.test(raw)) return 'AD_BREAK';

    // title="...",artist="" or "null": the automation itself says that nobody performs this
    const kvTitle = field(raw, 'title');
    const kvArtist = field(raw, 'artist');
    if (kvTitle && kvArtist !== null) {
      if (JINGLE.test(kvTitle)) return 'JINGLE';
      if (kvArtist.toLowerCase() === 'null') return 'AD_BREAK';
      return kvArtist ? 'SONG' : 'JINGLE';
    }
    if (TALK_ANYWHERE.test(raw)) return 'TALKING';

    const text = cleaned || raw.replace(/^[ -]+|[ -]+$/g, '');
    const sep = text.indexOf(' - ');
    const artist = sep > 0 ? text.slice(0, sep).trim() : '';
    const title = (sep > 0 ? text.slice(sep + 3) : text).trim();
    const station = squash(stationName);
    const artistKey = squash(artist);
    const artistIsStation = artistKey !== '' && (
      artistKey === station || artistKey === squash(title) || URL_ONLY.test(artist) || SITE_NAME.test(artist) ||
      (artistKey.length >= 4 && station.startsWith(artistKey) && STATION_WORD.test(artist)));
    if (!artist || artistIsStation) {
      if (AD_ALONE.test(title)) return 'AD_BREAK';
      if (TALK_ALONE.test(title)) return 'TALKING';
      if (JINGLE.test(title)) return 'JINGLE';
      if (artistIsStation || URL_ONLY.test(title)) return 'ON_AIR';
      const key = squash(title);
      if (!key || (station && key.includes(station) && key.length < station.length + 7)) return 'ON_AIR';
    }
    return cleaned ? 'SONG' : 'ON_AIR';
  }

  /**
   * Decides when a label replaces the song on screen. Songs show at once; ads and talk must last
   * LABEL_DELAY_MS first, and a jingle or station name IDLE_DELAY_MS, because stations flash both in
   * the middle of a song.
   */
  class AirTracker {
    constructor() { this.reset(); }

    reset() { this.shown = 'SONG'; this.pending = null; this.pendingAtMs = 0; }

    /** Returns true when `shown` changed. Call tick() after msUntilChange() for the delayed changes. */
    on(kind, nowMs) {
      if (kind === 'SONG') {
        const changed = this.shown !== 'SONG';
        this.reset();
        return changed;
      }
      // Jingles between two ads belong to the break
      if (kind === 'JINGLE' && this.shown !== 'SONG') return false;
      const target = kind === 'JINGLE' ? 'ON_AIR' : kind;
      if (target === this.shown) { this.pending = null; return false; }
      if (target === this.pending) return false;
      this.pending = target;
      this.pendingAtMs = nowMs + (target === 'ON_AIR' && this.shown === 'SONG' ? AirTracker.IDLE_DELAY_MS : AirTracker.LABEL_DELAY_MS);
      return false;
    }

    tick(nowMs) {
      if (!this.pending || nowMs < this.pendingAtMs) return false;
      this.shown = this.pending;
      this.pending = null;
      return true;
    }

    msUntilChange(nowMs) { return this.pending ? Math.max(0, this.pendingAtMs - nowMs) : null; }
  }
  AirTracker.LABEL_DELAY_MS = 5000;
  AirTracker.IDLE_DELAY_MS = 20000;

  const api = { LABELS, classify, AirTracker };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AutoWaveAir = api;
})(typeof window !== 'undefined' ? window : this);
