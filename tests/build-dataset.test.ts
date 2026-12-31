import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  EXTENDED_RADIUS_KM,
  ONATI_LAT,
  ONATI_LNG,
  buildDatasets,
  haversineKm,
  validateExtendedRecord,
  validateRecord,
} from '../scripts/build-dataset.mjs';

const tempDirs: string[] = [];

function makeTempWorkspace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xake-build-dataset-'));
  tempDirs.push(dir);
  const dataDir = path.join(dir, 'data', 'tournaments');
  const extendedPath = path.join(dir, 'data', 'extended-fide.json');
  const generatedDir = path.join(dir, 'src', 'generated');
  const publicDir = path.join(dir, 'public');
  fs.mkdirSync(dataDir, { recursive: true });
  return { dir, dataDir, extendedPath, generatedDir, publicDir };
}

function makeLocalRecord(overrides: Record<string, unknown> = {}) {
  return {
    slug: 'onati-txapelketa-2027',
    title: 'Oñati Txapelketa 2027',
    date_start: '2027-03-14',
    date_end: '2027-03-14',
    time_start: '10:00',
    time_end: '14:00',
    reg_open: '2027-02-01',
    reg_deadline: '2027-03-10',
    location: 'Zubikoa Kiroldegia',
    town: 'Oñati',
    province: 'Gipuzkoa',
    lat: 43.0342,
    lng: -2.4136,
    audience: 'both',
    categories_raw: ['Open'],
    eligible_categories: ['open'],
    min_birth_year: null,
    max_birth_year: null,
    age_data_complete: true,
    time_control: 'rapid',
    format: '7 rondas',
    elo_rated: true,
    elo_types: ['fide-rapid'],
    elo_detail: 'FIDE Rapid',
    fee: '10€',
    capacity: 100,
    organizer: 'Aloña Mendi',
    public_summary: 'Torneo rápido en Oñati',
    public_summary_eu: 'Txapelketa azkarra Oñatin',
    registration_info: 'Por correo',
    registration_info_eu: 'Posta elektronikoz',
    source_url: 'https://example.org/onati-2027',
    bases_url: null,
    chess_results_url: null,
    poster_path: null,
    field_stats: null,
    previous_edition: null,
    created: '2026-12-30',
    updated: '2026-12-30',
    ...overrides,
  };
}

function makeExtendedRecord(overrides: Record<string, unknown> = {}) {
  return {
    slug: 'london-fide-open-518035',
    title: 'London FIDE Open',
    date_start: '2027-04-10',
    date_end: '2027-04-12',
    time_start: null,
    time_end: null,
    reg_open: null,
    reg_deadline: null,
    location: null,
    town: 'London',
    province: 'GB',
    lat: 51.5074,
    lng: -0.1278,
    scope: 'extended',
    country: 'GB',
    fide_event_id: '518035',
    audience: 'open',
    categories_raw: [],
    eligible_categories: ['open'],
    min_birth_year: null,
    max_birth_year: null,
    age_data_complete: true,
    time_control: 'classical',
    format: '5 rounds Swiss',
    elo_rated: true,
    elo_types: ['fide-standard'],
    elo_detail: 'FIDE Standard',
    fee: null,
    capacity: null,
    organizer: null,
    public_summary: null,
    public_summary_eu: null,
    registration_info: null,
    registration_info_eu: null,
    source_url: 'https://ratings.fide.com/tournament_information.phtml?event=518035',
    bases_url: null,
    chess_results_url: null,
    poster_path: null,
    field_stats: null,
    previous_edition: null,
    created: '2026-12-30',
    updated: '2026-12-30',
    ...overrides,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('build-dataset extended validation & emission', () => {
  it('exports Oñati origin, 1000 km radius constant, and haversineKm', () => {
    expect(ONATI_LAT).toBe(43.0342);
    expect(ONATI_LNG).toBe(-2.4136);
    expect(EXTENDED_RADIUS_KM).toBe(1000);
    expect(haversineKm(ONATI_LAT, ONATI_LNG, ONATI_LAT, ONATI_LNG)).toBe(0);
    // London (~958 km straight-line) passes <= 1000 km
    const londonKm = haversineKm(ONATI_LAT, ONATI_LNG, 51.5074, -0.1278);
    expect(londonKm).toBeGreaterThan(940);
    expect(londonKm).toBeLessThan(980);
    // Amsterdam (~1130 km straight-line) exceeds 1000 km
    const amsterdamKm = haversineKm(ONATI_LAT, ONATI_LNG, 52.3676, 4.9041);
    expect(amsterdamKm).toBeGreaterThan(1000);
  });

  it('emits empty arrays to extended outputs when extended-fide.json is absent', () => {
    const ws = makeTempWorkspace();
    const local = makeLocalRecord();
    fs.writeFileSync(path.join(ws.dataDir, `${local.slug}.json`), JSON.stringify(local, null, 2));

    const result = buildDatasets({
      dataDir: ws.dataDir,
      extendedPath: ws.extendedPath,
      generatedDir: ws.generatedDir,
      publicDir: ws.publicDir,
      quiet: true,
    });

    expect(result).toEqual({ localCount: 1, extendedCount: 0 });
    expect(fs.readFileSync(path.join(ws.publicDir, 'tournaments-extended.json'), 'utf-8')).toBe('[]');
    expect(fs.readFileSync(path.join(ws.generatedDir, 'tournaments-extended.json'), 'utf-8')).toBe('[]');
  });

  it('validates a valid London extended record, emits minified JSON, and normalizes s1.chess-results.com URLs', () => {
    const ws = makeTempWorkspace();
    const local = makeLocalRecord();
    fs.writeFileSync(path.join(ws.dataDir, `${local.slug}.json`), JSON.stringify(local, null, 2));

    const extLate = makeExtendedRecord({
      slug: 'london-fide-open-518035',
      date_start: '2027-04-10',
      date_end: '2027-04-12',
      chess_results_url: 'http://s1.chess-results.com/tnr999999.aspx?lan=1&SNode=S0',
      source_url: 'http://s1.chess-results.com/tnr999999.aspx?lan=2&snode=S1',
    });
    const extEarly = makeExtendedRecord({
      slug: 'paris-rapid-open-518001',
      title: 'Paris Rapid Open',
      date_start: '2027-02-20',
      date_end: '2027-02-20',
      town: 'Paris',
      province: 'FR',
      country: 'FR',
      lat: 48.8566,
      lng: 2.3522,
      elo_types: ['fide-rapid'],
      fide_event_id: '518001',
      field_stats: {
        participants_count: 80,
        sections: [
          {
            label: 'Open A',
            participants_count: 80,
            chess_results_url: 'http://s2.chess-results.com/tnr888888.aspx?lan=1&SNode=S0',
          },
        ],
        fide_federated_pct: null,
        fide_elo_pct: null,
        elo_avg: null,
        elo_min: null,
        elo_max: null,
        checked_at: '2026-12-30',
      },
      previous_edition: {
        year: 2026,
        participants_count: 72,
        chess_results_url: 'http://s3.chess-results.com/tnr777777.aspx?lan=1&SNode=S0',
      },
    });

    expect(validateExtendedRecord(extLate, 'extended-fide.json[0]')).toEqual([]);
    expect(validateExtendedRecord(extEarly, 'extended-fide.json[1]')).toEqual([]);

    fs.writeFileSync(ws.extendedPath, JSON.stringify([extLate, extEarly], null, 2));

    const result = buildDatasets({
      dataDir: ws.dataDir,
      extendedPath: ws.extendedPath,
      generatedDir: ws.generatedDir,
      publicDir: ws.publicDir,
      quiet: true,
    });

    expect(result).toEqual({ localCount: 1, extendedCount: 2 });

    const publicRaw = fs.readFileSync(path.join(ws.publicDir, 'tournaments-extended.json'), 'utf-8');
    const generatedRaw = fs.readFileSync(path.join(ws.generatedDir, 'tournaments-extended.json'), 'utf-8');
    expect(publicRaw).not.toContain('\n');
    expect(generatedRaw).not.toContain('\n');
    expect(publicRaw).toBe(generatedRaw);

    const emitted = JSON.parse(publicRaw);
    expect(emitted.map((r: { slug: string }) => r.slug)).toEqual([
      'paris-rapid-open-518001',
      'london-fide-open-518035',
    ]);
    expect(emitted[1].chess_results_url).toBe('https://chess-results.com/tnr999999.aspx?lan=1');
    expect(emitted[1].source_url).toBe('https://chess-results.com/tnr999999.aspx?lan=2');
    expect(emitted[0].field_stats.sections[0].chess_results_url).toBe('https://chess-results.com/tnr888888.aspx?lan=1');
    expect(emitted[0].previous_edition.chess_results_url).toBe('https://chess-results.com/tnr777777.aspx?lan=1');
  });

  it('keeps local validateRecord strict on Basque lat/lng box and poster path relative to publicDir', () => {
    const ws = makeTempWorkspace();
    const postersDir = path.join(ws.publicDir, 'posters');
    fs.mkdirSync(postersDir, { recursive: true });
    fs.writeFileSync(path.join(postersDir, 'onati.png'), 'png');

    const okLocal = makeLocalRecord({ poster_path: '/posters/onati.png' });
    expect(validateRecord(okLocal, 'onati-txapelketa-2027.json', { publicDir: ws.publicDir })).toEqual([]);

    const londonLocal = makeLocalRecord({ lat: 51.5074, lng: -0.1278 });
    const errs = validateRecord(londonLocal, 'onati-txapelketa-2027.json', { publicDir: ws.publicDir });
    expect(errs.some((e: string) => /lat/i.test(e))).toBe(true);
  });

  it('rejects invalid scope and country', () => {
    expect(validateExtendedRecord(makeExtendedRecord({ scope: 'local' }), 'ext[0]').length).toBeGreaterThan(0);
    const noScope = makeExtendedRecord();
    delete (noScope as Record<string, unknown>).scope;
    expect(validateExtendedRecord(noScope, 'ext[0]').length).toBeGreaterThan(0);

    expect(validateExtendedRecord(makeExtendedRecord({ country: 'NL' }), 'ext[0]').length).toBeGreaterThan(0);
    const noCountry = makeExtendedRecord();
    delete (noCountry as Record<string, unknown>).country;
    expect(validateExtendedRecord(noCountry, 'ext[0]').length).toBeGreaterThan(0);
  });

  it('rejects non-FIDE or missing elo rating flags', () => {
    expect(validateExtendedRecord(makeExtendedRecord({ elo_rated: false }), 'ext[0]').length).toBeGreaterThan(0);
    expect(validateExtendedRecord(makeExtendedRecord({ elo_rated: null }), 'ext[0]').length).toBeGreaterThan(0);
    expect(validateExtendedRecord(makeExtendedRecord({ elo_types: [] }), 'ext[0]').length).toBeGreaterThan(0);
    expect(validateExtendedRecord(makeExtendedRecord({ elo_types: ['feda'] }), 'ext[0]').length).toBeGreaterThan(0);
  });

  it('rejects missing, non-http(s), or drive.google.com source_url and other drive links', () => {
    expect(validateExtendedRecord(makeExtendedRecord({ source_url: null }), 'ext[0]').length).toBeGreaterThan(0);
    expect(validateExtendedRecord(makeExtendedRecord({ source_url: '' }), 'ext[0]').length).toBeGreaterThan(0);
    expect(
      validateExtendedRecord(makeExtendedRecord({ source_url: 'javascript:alert(1)' }), 'ext[0]').length,
    ).toBeGreaterThan(0);
    expect(
      validateExtendedRecord(makeExtendedRecord({ source_url: 'https://' }), 'ext[0]').length,
    ).toBeGreaterThan(0);
    expect(
      validateExtendedRecord(makeExtendedRecord({ source_url: 'https://foo bar' }), 'ext[0]').length,
    ).toBeGreaterThan(0);
    expect(
      validateExtendedRecord(makeExtendedRecord({ source_url: 'https://drive.google.com/file/d/abc' }), 'ext[0]').length,
    ).toBeGreaterThan(0);
    expect(
      validateExtendedRecord(makeExtendedRecord({ bases_url: 'https://drive.google.com/file/d/xyz' }), 'ext[0]').length,
    ).toBeGreaterThan(0);
  });

  it('rejects forbidden private keys', () => {
    for (const key of ['notes', 'status', 'drive_url', 'calendar_event_id']) {
      const bad = makeExtendedRecord({ [key]: 'secret' });
      const errs = validateExtendedRecord(bad, 'ext[0]');
      expect(errs.some((e: string) => e.includes(key))).toBe(true);
    }
  });

  it('rejects date_end < date_start and accepts date_end >= date_start', () => {
    expect(
      validateExtendedRecord(makeExtendedRecord({ date_start: '2027-04-12', date_end: '2027-04-10' }), 'ext[0]').length,
    ).toBeGreaterThan(0);
    expect(
      validateExtendedRecord(makeExtendedRecord({ date_start: '2027-04-10', date_end: '2027-04-10' }), 'ext[0]'),
    ).toEqual([]);
  });

  it('rejects invalid fide_event_id type or non-numeric format', () => {
    expect(validateExtendedRecord(makeExtendedRecord({ fide_event_id: 518035 }), 'ext[0]').length).toBeGreaterThan(0);
    expect(validateExtendedRecord(makeExtendedRecord({ fide_event_id: '' }), 'ext[0]').length).toBeGreaterThan(0);
    expect(validateExtendedRecord(makeExtendedRecord({ fide_event_id: '518035&x=1' }), 'ext[0]').length).toBeGreaterThan(0);
    expect(validateExtendedRecord(makeExtendedRecord({ fide_event_id: null }), 'ext[0]')).toEqual([]);
  });

  it('rejects scope "extended" inside local records', () => {
    const badLocal = makeLocalRecord({ scope: 'extended' });
    expect(validateRecord(badLocal, `${badLocal.slug}.json`).length).toBeGreaterThan(0);
  });

  it('rejects coordinates outside wider box or beyond 1000 km straight-line from Oñati', () => {
    // Amsterdam (~1,130 km from Oñati, inside box [34, 53] x [-10.5, 11])
    const amsterdamErrs = validateExtendedRecord(
      makeExtendedRecord({ town: 'Amsterdam', lat: 52.3676, lng: 4.9041 }),
      'ext[0]',
    );
    expect(amsterdamErrs.some((e: string) => /1000|radius/i.test(e))).toBe(true);

    // Tenerife (outside box and > 1000 km)
    const tenerifeErrs = validateExtendedRecord(
      makeExtendedRecord({ town: 'Tenerife', country: 'ES', lat: 28.4636, lng: -16.2518 }),
      'ext[0]',
    );
    expect(tenerifeErrs.length).toBeGreaterThan(0);

    // Outside wider lng box east (> 11)
    const eastBoxErrs = validateExtendedRecord(
      makeExtendedRecord({ town: 'OutEast', lat: 45.0, lng: 11.5 }),
      'ext[0]',
    );
    expect(eastBoxErrs.some((e: string) => /lng/i.test(e))).toBe(true);
  });

  it('rejects duplicate extended slugs and collisions with local tournament slugs', () => {
    const wsDup = makeTempWorkspace();
    const a = makeExtendedRecord({ slug: 'dup-open-1' });
    const b = makeExtendedRecord({ slug: 'dup-open-1', title: 'Duplicate Open' });
    fs.writeFileSync(wsDup.extendedPath, JSON.stringify([a, b]));
    expect(() =>
      buildDatasets({
        dataDir: wsDup.dataDir,
        extendedPath: wsDup.extendedPath,
        generatedDir: wsDup.generatedDir,
        publicDir: wsDup.publicDir,
        quiet: true,
      }),
    ).toThrow(/duplicate/i);
    expect(fs.existsSync(path.join(wsDup.publicDir, 'tournaments.json'))).toBe(false);
    expect(fs.existsSync(path.join(wsDup.publicDir, 'tournaments-extended.json'))).toBe(false);
    expect(fs.existsSync(path.join(wsDup.generatedDir, 'tournaments-extended.json'))).toBe(false);

    const wsCol = makeTempWorkspace();
    const local = makeLocalRecord({ slug: 'shared-slug' });
    const ext = makeExtendedRecord({ slug: 'shared-slug' });
    fs.writeFileSync(path.join(wsCol.dataDir, `${local.slug}.json`), JSON.stringify(local));
    fs.writeFileSync(wsCol.extendedPath, JSON.stringify([ext]));
    expect(() =>
      buildDatasets({
        dataDir: wsCol.dataDir,
        extendedPath: wsCol.extendedPath,
        generatedDir: wsCol.generatedDir,
        publicDir: wsCol.publicDir,
        quiet: true,
      }),
    ).toThrow(/collid|local/i);
    expect(fs.existsSync(path.join(wsCol.publicDir, 'tournaments.json'))).toBe(false);
    expect(fs.existsSync(path.join(wsCol.publicDir, 'tournaments-extended.json'))).toBe(false);
    expect(fs.existsSync(path.join(wsCol.generatedDir, 'tournaments-extended.json'))).toBe(false);
  });

  it('rejects invalid JSON or non-array root in extended-fide.json', () => {
    const wsBadJson = makeTempWorkspace();
    fs.writeFileSync(wsBadJson.extendedPath, '{not json');
    expect(() =>
      buildDatasets({
        dataDir: wsBadJson.dataDir,
        extendedPath: wsBadJson.extendedPath,
        generatedDir: wsBadJson.generatedDir,
        publicDir: wsBadJson.publicDir,
        quiet: true,
      }),
    ).toThrow(/invalid json/i);

    const wsObj = makeTempWorkspace();
    fs.writeFileSync(wsObj.extendedPath, JSON.stringify({ items: [] }));
    expect(() =>
      buildDatasets({
        dataDir: wsObj.dataDir,
        extendedPath: wsObj.extendedPath,
        generatedDir: wsObj.generatedDir,
        publicDir: wsObj.publicDir,
        quiet: true,
      }),
    ).toThrow(/array/i);
  });
});
