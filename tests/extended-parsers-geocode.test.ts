import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_NOMINATIM_UA,
  createGeocoder,
  geocodeCacheKey,
  isUsableCity,
} from '../scripts/extended/geocode.mjs';
import {
  FIDE_FED_TO_COUNTRY,
  decodeHtmlEntities,
  parseFedaHtml,
  parseFfeDetailHtml,
  parseFfeListHtml,
  parseFideDetailHtml,
  parseFideDetailWithIdentity,
  parseFideListPayload,
  parseInfo64Payload,
  parseTorneosDeAjedrezHtml,
} from '../scripts/extended/parsers.mjs';

const tempDirs: string[] = [];

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xake-ext-p6-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('decodeHtmlEntities', () => {
  it('decodes named, accented, decimal, and hex entities in a single pass', () => {
    expect(
      decodeHtmlEntities(
        'Caf&eacute; d&#39;&Eacute;checs &amp; C&iacute;a &quot;A&quot; &lt;2027&gt; &#x00F1; &nbsp; &amp;lt;',
      ),
    ).toBe('Café d\'Échecs & Cía "A" <2027> ñ   &lt;');
    expect(decodeHtmlEntities('Cr&egrave;me &ecirc;tre &agrave; &ccedil;a &oacute; &uacute;')).toBe(
      'Crème être à ça ó ú',
    );
    expect(decodeHtmlEntities('&#999999999;')).toBe('&#999999999;');
    expect(decodeHtmlEntities(null as unknown as string)).toBe('');
  });
});

describe('parseFedaHtml', () => {
  it('extracts embedded map-torneos-data JSON with full FEDA metadata and ritmo fallback', () => {
    const payload = [
      {
        id: '101',
        idtorneo: '518035',
        nombre: 'Open Internacional de &Aacute;vila',
        ciudad: '&Aacute;vila',
        provincia: 'Ávila',
        fechai_raw: '2027-07-10 09:00:00',
        fechaf: '16/07/2027',
        tipo: 'STD',
        ritmo: '90+30',
        ronda: '9',
        tipo_torneo: 'Open',
        web: 'https://openavila.es/',
        premios: '6000 €',
        edad_min: '8',
        edad_max: '18',
        femenino: '0',
      },
      {
        id: '102',
        idtorneo: '',
        nombre: 'Open Blitz Verano',
        ciudad: 'Burgos',
        provincia: 'Burgos',
        fechai_raw: '2027-08-05',
        fechaf: '2027-08-05',
        tipo: '',
        ritmo: '3+2',
        ronda: '11',
        tipo_torneo: 'Open',
        web: 'https://drive.google.com/file/d/abc/view',
        premios: '',
        edad_min: null,
        edad_max: '',
        femenino: 'sí',
      },
    ];
    const html = `<!doctype html><html><body>
      <script type="application/json" id="map-torneos-data">${JSON.stringify(payload)}</script>
    </body></html>`;

    const rows = parseFedaHtml(html);
    expect(rows).toHaveLength(2);

    expect(rows[0]).toMatchObject({
      source: 'feda',
      source_id: '101',
      country: 'ES',
      fide_event_id: '518035',
      title: 'Open Internacional de Ávila',
      town: 'Ávila',
      province: 'Ávila',
      date_start: '2027-07-10',
      date_end: '2027-07-16',
      tipo_torneo: 'Open',
      edad_min: 8,
      edad_max: 18,
      femenino: false,
      prizes: '6000 €',
      rounds: 9,
      format: '90+30',
      source_url: 'https://openavila.es/',
      elo_rated: true,
      elo_types: ['fide-standard'],
      time_control: 'classical',
    });

    expect(rows[1]).toMatchObject({
      source: 'feda',
      source_id: '102',
      country: 'ES',
      fide_event_id: null,
      title: 'Open Blitz Verano',
      date_start: '2027-08-05',
      date_end: '2027-08-05',
      edad_min: null,
      edad_max: null,
      femenino: true,
      rounds: 11,
      format: '3+2',
      source_url: null,
      elo_rated: false,
      elo_types: ['fide-blitz'],
      time_control: 'blitz',
    });
  });

  it('preserves inverted date_end < date_start and rejects impossible dates like 2027-02-30', () => {
    const payload = [
      {
        id: '201',
        idtorneo: '518040',
        nombre: 'Open Invertido',
        ciudad: 'Madrid',
        fechai_raw: '2027-05-10',
        fechaf: '2027-05-08',
        tipo: 'STD',
      },
      {
        id: '202',
        idtorneo: '518041',
        nombre: 'Fecha Imposible',
        ciudad: 'Madrid',
        fechai_raw: '2027-02-30',
        fechaf: '2027-03-01',
        tipo: 'STD',
      },
    ];
    const rows = parseFedaHtml(
      `<script type="application/json" id="map-torneos-data">${JSON.stringify(payload)}</script>`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].date_start).toBe('2027-05-10');
    expect(rows[0].date_end).toBe('2027-05-08');
  });

  it('returns [] gracefully when script block is missing or JSON is invalid', () => {
    expect(parseFedaHtml('<html><body>empty</body></html>')).toEqual([]);
    expect(parseFedaHtml('<script id="map-torneos-data">{bad json</script>')).toEqual([]);
    expect(parseFedaHtml('<script id="map-torneos-data">{"not":"array"}</script>')).toEqual([]);

    const cleaned = parseFedaHtml(
      `<script type="application/json" id="map-torneos-data">${JSON.stringify([
        {
          id: 1,
          idtorneo: 503457,
          nombre: 'V Open Alcorcon',
          ciudad: 'Alcorcon (Madrid)',
          provincia: 'Madrid',
          fechai_raw: '2027-01-03',
          fechaf: '03/01/2027',
          tipo: 'RPD',
          tipo_torneo: 'Open',
        },
        {
          id: 2,
          idtorneo: 516549,
          nombre: 'Torneig de Nadal',
          ciudad: 'Binissalem (Mallorca)',
          provincia: 'Illes Balears',
          fechai_raw: '2026-12-26',
          fechaf: '30/12/2026',
          tipo: 'STD',
          tipo_torneo: 'Open',
        },
        {
          id: 3,
          idtorneo: 516553,
          nombre: 'IV Torneo Mutxamel',
          ciudad: 'Mutxamel (Alicante)',
          provincia: 'Alacant/Alicante',
          fechai_raw: '2027-01-02',
          fechaf: '02/01/2027',
          tipo: 'STD',
          tipo_torneo: 'Open',
        },
      ])}</script>`,
    );
    expect(cleaned.map((r: { town: string }) => r.town)).toEqual([
      'Alcorcon',
      'Binissalem (Mallorca)',
      'Mutxamel',
    ]);
  });
});

describe('parseFfeListHtml and parseFfeDetailHtml', () => {
  it('extracts unique refs (handling &amp;), hidden ASP.NET form state, and deduplicated pager postback objects', () => {
    const html = `
      <form method="post">
        <input type="hidden" name="__VIEWSTATE" id="__VIEWSTATE" value="abc+/123=" />
        <input value="BEEF01" name="__VIEWSTATEGENERATOR" type="hidden" />
        <input type="hidden" name="__EVENTVALIDATION" value="val&amp;sig" />
        <a href="javascript:__doPostBack('ctl00$ContentPlaceHolderMain$PagerFooter$ctl02$ctl00','')">2 footer first</a>
        <a href="FicheTournoi.aspx?Action=ANNONCE&amp;Ref=70123">Open Pau</a>
        <a href="ficheTournoi.aspx?ref=70123">Open Pau dup</a>
        <a href="FicheTournoi.aspx?Ref=70456">Open Bordeaux</a>
        <a href="javascript:__doPostBack('ctl00$ContentPlaceHolderMain$PagerHeader$ctl02$ctl00','')">2 header preferred</a>
        <a href="javascript:__doPostBack('ctl00$ContentPlaceHolderMain$PagerHeader$ctl02$ctl00','')">2 header dup</a>
        <a href="javascript:__doPostBack('ctl00$ContentPlaceHolderMain$GridView1','Page$3')">3 grid</a>
        <a href="javascript:__doPostBack('ctl00$ContentPlaceHolderMain$GridView1','Page$3')">3 grid dup</a>
        <a href="javascript:__doPostBack('ctl00$ContentPlaceHolderMain$BtnFilter','')">ignore non-pager</a>
      </form>
    `;
    const parsed = parseFfeListHtml(html);
    expect(parsed.refs).toEqual(['70123', '70456']);
    expect(parsed.formState).toEqual({
      __VIEWSTATE: 'abc+/123=',
      __VIEWSTATEGENERATOR: 'BEEF01',
      __EVENTVALIDATION: 'val&sig',
    });
    expect(parsed.nextPageTargets).toEqual([
      { eventTarget: 'ctl00$ContentPlaceHolderMain$PagerHeader$ctl02$ctl00', eventArgument: '' },
      { eventTarget: 'ctl00$ContentPlaceHolderMain$GridView1', eventArgument: 'Page$3' },
    ]);
  });

  it('parses FFE detail page with FIDE flag yes, département, fees, external website, and FIDE link', () => {
    const html = `
      <html>
        <head><title>Open de Pau - FFE</title></head>
        <body>
          <h1>Open International de Pau</h1>
          <table>
            <tr><td>Ville</td><td>Pau (64)</td></tr>
            <tr><td>D&eacute;partement</td><td>64 - Pyr&eacute;n&eacute;es-Atlantiques</td></tr>
            <tr><td>Dates</td><td>Du 12/04/2027 au 18/04/2027</td></tr>
            <tr><td>Prise en compte Elo FIDE</td><td>Standard</td></tr>
            <tr><td>Cadence</td><td>90 min + 30 sec/coup</td></tr>
            <tr><td>Nombre de rondes</td><td>9</td></tr>
            <tr><td>Adresse</td><td>Palais Beaumont, All&eacute;e Alfred de Musset</td></tr>
            <tr><td>Senior</td><td>45 &euro;</td></tr>
            <tr><td>Jeunes</td><td>22 &euro;</td></tr>
            <tr><td>Organisateur</td><td>Echiquier Henri IV - - 06834422 (contact@pau-echecs.fr)</td></tr>
            <tr><td>Site web</td><td><a href="https://pau-echecs.fr/open-2027">pau-echecs.fr</a></td></tr>
          </table>
          <a href="https://ratings.fide.com/tournament_information.phtml?event=599123">FIDE</a>
        </body>
      </html>
    `;
    const cand = parseFfeDetailHtml(html, '70123');
    expect(cand).not.toBeNull();
    expect(cand).toMatchObject({
      source: 'ffe',
      source_id: '70123',
      country: 'FR',
      title: 'Open International de Pau',
      town: 'Pau',
      province: '64 - Pyrénées-Atlantiques',
      date_start: '2027-04-12',
      date_end: '2027-04-18',
      elo_rated: true,
      elo_types: ['fide-standard'],
      time_control: 'classical',
      format: '90 min + 30 sec/coup',
      rounds: 9,
      location: 'Palais Beaumont, Allée Alfred de Musset',
      fee: 'Senior: 45 € / Jeunes: 22 €',
      source_url: 'https://pau-echecs.fr/open-2027',
      fide_event_id: '599123',
    });
    expect(cand?.organizer).toContain('Echiquier Henri IV');
    expect(cand?.organizer).not.toContain('contact@pau-echecs.fr');
    expect(cand?.organizer).not.toContain('06834422');
    expect(cand?.organizer).not.toContain('- -');
  });

  it('marks elo_rated false when Prise en compte Elo FIDE is Non or blank and falls back to FFE URL', () => {
    const htmlNon = `
      <html><body>
        <h2>Rapide de Bayonne</h2>
        <table>
          <tr><td>Ville</td><td>Bayonne (64)</td></tr>
          <tr><td>Date de d&eacute;but</td><td>20/05/2027</td></tr>
          <tr><td>Date de fin</td><td>20/05/2027</td></tr>
          <tr><td>Prise en compte Elo FIDE</td><td>Non</td></tr>
          <tr><td>Cadence</td><td>15 min + 5 sec</td></tr>
          <tr><td>Site web</td><td>https://drive.google.com/file/d/abc/view</td></tr>
        </table>
      </body></html>
    `;
    const candNon = parseFfeDetailHtml(htmlNon, '70999');
    expect(candNon).toMatchObject({
      elo_rated: false,
      elo_types: [],
      time_control: 'rapid',
      source_url: 'https://www.echecs.asso.fr/FicheTournoi.aspx?Ref=70999',
      fide_event_id: null,
    });

    const htmlBlank = `
      <html><body>
        <h1>Tournoi d'Orthez</h1>
        <p>Ville : Orthez</p>
        <p>Date : 2027-06-01</p>
        <p>Prise en compte Elo FIDE : -</p>
      </body></html>
    `;
    expect(parseFfeDetailHtml(htmlBlank, '71000')?.elo_rated).toBe(false);
    expect(parseFfeDetailHtml('<html><body>no title or date</body></html>', '1')).toBeNull();
  });

  it('falls back to FFE URL instead of sponsor/footer links, rejects Non homologué, and preserves inverted dates & ISO timestamps', () => {
    const htmlSponsor = `
      <html><body>
        <header><a href="https://sponsor.example.org/banner">Sponsor</a></header>
        <h1>Open de Dax</h1>
        <table>
          <tr><td>Ville</td><td>Dax (40)</td></tr>
          <tr><td>Date de d&eacute;but</td><td>2027-06-12T09:00:00</td></tr>
          <tr><td>Date de fin</td><td>2027-06-10T18:00:00</td></tr>
          <tr><td>Prise en compte Elo FIDE</td><td>Non homologu&eacute;</td></tr>
        </table>
        <footer><a href="https://footer-partner.example.org">Partner</a></footer>
      </body></html>
    `;
    const cand = parseFfeDetailHtml(htmlSponsor, '71234');
    expect(cand).toMatchObject({
      source_url: 'https://www.echecs.asso.fr/FicheTournoi.aspx?Ref=71234',
      elo_rated: false,
      date_start: '2027-06-12',
      date_end: '2027-06-10',
    });
  });

  it('parses real FFE ASP.NET span layout with French prose dates, bracketed cadence, and LinkPdf bases_url', () => {
    const html = `
      <table id="ctl00_ContentPlaceHolderMain_TableTournoi">
        <tr><td colspan="2"><span id="ctl00_ContentPlaceHolderMain_LabelNom">1er Open du Mana Chess Club de Outreau</span></td></tr>
        <tr><td colspan="2"><span id="ctl00_ContentPlaceHolderMain_LabelLieu">62 - OUTREAU</span></td></tr>
        <tr><td>Dates : </td><td><span id="ctl00_ContentPlaceHolderMain_LabelDates">vendredi 01 janvier 2027 - dimanche 03 janvier 2027</span></td></tr>
        <tr><td>Prise en compte Elo FIDE : </td><td><span id="ctl00_ContentPlaceHolderMain_LabelEloFide">FIDE F&eacute;vrier 2027</span></td></tr>
        <tr><td>Nombre de rondes : </td><td><span id="ctl00_ContentPlaceHolderMain_LabelNbrRondes">6</span></td></tr>
        <tr><td>Cadence : </td><td><span id="ctl00_ContentPlaceHolderMain_LabelCadence">60' + [30"]</span></td></tr>
        <tr><td>Organisateur : </td><td><span id="ctl00_ContentPlaceHolderMain_LabelOrganisateur">Mana Chess Club</span></td></tr>
        <tr><td>Adresse : </td><td><span id="ctl00_ContentPlaceHolderMain_LabelAdresse">Salle Henri Blanpain, Outreau</span></td></tr>
        <tr><td>Inscription Senior : </td><td><span id="ctl00_ContentPlaceHolderMain_LabelInscriptionSenior">30 &euro;</span></td></tr>
        <tr><td>Inscription Jeunes : </td><td><span id="ctl00_ContentPlaceHolderMain_LabelInscriptionJeune">15 &euro;</span></td></tr>
        <tr><td>Document compl&eacute;mentaire : </td><td><a id="ctl00_ContentPlaceHolderMain_LinkPdf" href="Tournois/Id/73239/73239.pdf">PDF</a></td></tr>
      </table>
    `;
    expect(parseFfeDetailHtml(html, '73239')).toMatchObject({
      source: 'ffe',
      source_id: '73239',
      country: 'FR',
      title: '1er Open du Mana Chess Club de Outreau',
      town: 'OUTREAU',
      province: '62',
      date_start: '2027-01-01',
      date_end: '2027-01-03',
      elo_rated: true,
      elo_types: ['fide-standard'],
      time_control: 'classical',
      rounds: 6,
      fee: 'Senior: 30 € / Jeunes: 15 €',
      source_url: 'https://www.echecs.asso.fr/FicheTournoi.aspx?Ref=73239',
      bases_url: 'https://www.echecs.asso.fr/Tournois/Id/73239/73239.pdf',
    });
  });
});

describe('parseFideListPayload and parseFideDetailHtml', () => {
  it('maps all 13 federations to the 10 country codes and rejects unknown federations', () => {
    expect(Object.keys(FIDE_FED_TO_COUNTRY).sort()).toEqual([
      'AND',
      'BEL',
      'ENG',
      'ESP',
      'FRA',
      'GCI',
      'ITA',
      'JCI',
      'LUX',
      'MCO',
      'POR',
      'SUI',
      'WAL',
    ]);
    expect(new Set(Object.values(FIDE_FED_TO_COUNTRY))).toEqual(
      new Set(['ES', 'FR', 'PT', 'AD', 'MC', 'CH', 'IT', 'LU', 'BE', 'GB']),
    );
    expect(FIDE_FED_TO_COUNTRY.ENG).toBe('GB');
    expect(FIDE_FED_TO_COUNTRY.WAL).toBe('GB');
    expect(FIDE_FED_TO_COUNTRY.JCI).toBe('GB');
    expect(FIDE_FED_TO_COUNTRY.GCI).toBe('GB');
    expect(FIDE_FED_TO_COUNTRY.MCO).toBe('MC');
    expect(FIDE_FED_TO_COUNTRY.LUX).toBe('LU');

    for (const [fed, expectedCountry] of Object.entries(FIDE_FED_TO_COUNTRY)) {
      const parsed = parseFideListPayload(
        {
          data: [
            ['518035', 'Open &amp; Cup', 'Test City', 'S', '2027-09-01', '2027-09-07', 'Oct 27', '2027-10-01'],
          ],
        },
        fed,
      );
      expect(parsed).toHaveLength(1);
      expect(parsed[0]).toMatchObject({
        source: 'fide',
        source_id: '518035',
        fide_event_id: '518035',
        country: expectedCountry,
        title: 'Open & Cup',
        town: 'Test City',
        system: 's',
        date_start: '2027-09-01',
        date_end: '2027-09-07',
        source_url: 'https://ratings.fide.com/tournament_information.phtml?event=518035',
        elo_rated: true,
        elo_types: [],
        time_control: null,
      });
      expect(parsed[0].province).toBeTruthy();
    }

    expect(parseFideListPayload([['1', 'A', 'B', 's', '2027-09-01', '']], 'NED')).toEqual([]);

    const inverted = parseFideListPayload(
      [['518099', 'Inverted Open', 'Paris', 'S', '2027-09-10', '2027-09-08']],
      'FRA',
    );
    expect(inverted[0]).toMatchObject({ date_start: '2027-09-10', date_end: '2027-09-08' });
    expect(
      parseFideListPayload([['518100', 'Bad Date Open', 'Paris', 'S', '2027-02-30', '']], 'FRA'),
    ).toEqual([]);
  });

  it('extracts Time Control, End Date, Number of players, and Date registered from FIDE detail HTML', () => {
    const html = `
      <table class="details_table">
        <tr><td>Time Control</td><td>Standard 90 minutes plus 30 sec/move</td></tr>
        <tr><td>End date:</td><td>2027-09-07</td></tr>
        <tr><td>No. of players</td><td>142</td></tr>
        <tr><td>Date registered</td><td>15/03/2027</td></tr>
      </table>
    `;
    expect(parseFideDetailHtml(html)).toEqual({
      timeControlRaw: 'Standard 90 minutes plus 30 sec/move',
      endDate: '2027-09-07',
      playersCount: 142,
      registeredDate: '2027-03-15',
    });

    expect(
      parseFideDetailHtml('<table><tr><td>Number of players</td><td>1,240</td></tr></table>').playersCount,
    ).toBe(1240);
    expect(parseFideDetailHtml('')).toEqual({
      timeControlRaw: null,
      endDate: null,
      playersCount: null,
      registeredDate: null,
    });

    const withIdHtml = `
      <table>
        <tr><td class=info_table_l>Event code</td><td>&nbsp;514681</td></tr>
        <tr><td class=info_table_l>Tournament Name</td><td>&nbsp;50. Zuercher Weihnachtsopen RAPID</td></tr>
        <tr><td class=info_table_l>City</td><td>&nbsp;Zurich</td></tr>
        <tr><td class=info_table_l>Number of players</td><td>&nbsp;100</td></tr>
        <tr><td class=info_table_l>Start Date</td><td>&nbsp;2026-12-30</td></tr>
        <tr><td class=info_table_l>End Date</td><td>&nbsp;2026-12-30</td></tr>
        <tr><td class=info_table_l>Time Control</td><td>&nbsp;Rapid: 10 minutes for game with 3 seconds increment from move 1</td></tr>
      </table>
    `;
    expect(parseFideDetailWithIdentity(withIdHtml)).toMatchObject({
      eventCode: '514681',
      eventName: '50. Zuercher Weihnachtsopen RAPID',
      city: 'Zurich',
      startDate: '2026-12-30',
      endDate: '2026-12-30',
      playersCount: 100,
      timeControlRaw: 'Rapid: 10 minutes for game with 3 seconds increment from move 1',
    });
  });
});

describe('parseInfo64Payload and parseTorneosDeAjedrezHtml', () => {
  it('parses info64 events from array or wrapped payload and builds URLs from slug', () => {
    const events = parseInfo64Payload({
      events: [
        { title: 'Open Zarautz', city: 'Zarautz', start: '2027-05-01', slug: 'open-zarautz-2027' },
        { name: 'Open Bilbao', town: 'Bilbao', startDate: '02/06/2027', url: 'https://info64.org/open-bilbao' },
        { title: 'Bad Drive', city: 'Madrid', date_start: '2027-06-03', url: 'https://drive.google.com/x' },
      ],
    });
    expect(events).toEqual([
      {
        title: 'Open Zarautz',
        city: 'Zarautz',
        rawLocation: 'Zarautz',
        fideEventId: null,
        dateStart: '2027-05-01',
        url: 'https://info64.org/open-zarautz-2027',
      },
      {
        title: 'Open Bilbao',
        city: 'Bilbao',
        rawLocation: 'Bilbao',
        fideEventId: null,
        dateStart: '2027-06-02',
        url: 'https://info64.org/open-bilbao',
      },
    ]);
  });

  it('normalizes real info64 round-per-row relative URLs and deduplicates by earliest start date', () => {
    const events = parseInfo64Payload([
      {
        id: 'ii-torneo-ano-nuevo',
        title: 'R.2 - II Torneo Año Nuevo (Zaragoza)',
        start: '2027-01-03T10:00:00',
        url: '/ii-torneo-ano-nuevo',
      },
      {
        id: 'ii-torneo-ano-nuevo',
        title: 'R.1 - II Torneo Año Nuevo (Zaragoza)',
        start: '2027-01-02T16:00:00',
        url: '/ii-torneo-ano-nuevo',
      },
      {
        id: 'roquetas-u2150',
        title: 'R.1 - Roquetas Chess Festival 2027 - XIV Open U2150 (500131) (Hotel Bahía Serena, Roquetas de Mar, Almeria)',
        start: '2027-01-03T16:00:00',
        url: '/roquetas-chess-festival-2027-open-u2150',
      },
      {
        id: 'alcorcon-rapidas',
        title: 'R.1 - V Open de Rapidas Diagonal Alcorcon (Alcorcon (Madrid))',
        start: '2027-01-03T10:00:00',
        url: '/v-open-de-rapidas-de-navidad-diagonal-alcorcon',
      },
    ]);
    expect(events).toEqual([
      {
        title: 'II Torneo Año Nuevo',
        city: 'Zaragoza',
        rawLocation: 'Zaragoza',
        fideEventId: null,
        dateStart: '2027-01-02',
        url: 'https://info64.org/ii-torneo-ano-nuevo',
      },
      {
        title: 'Roquetas Chess Festival 2027 - XIV Open U2150',
        city: 'Hotel Bahía Serena, Roquetas de Mar, Almeria',
        rawLocation: 'Hotel Bahía Serena, Roquetas de Mar, Almeria',
        fideEventId: '500131',
        dateStart: '2027-01-03',
        url: 'https://info64.org/roquetas-chess-festival-2027-open-u2150',
      },
      {
        title: 'V Open de Rapidas Diagonal Alcorcon',
        city: 'Alcorcon',
        rawLocation: 'Alcorcon (Madrid)',
        fideEventId: null,
        dateStart: '2027-01-03',
        url: 'https://info64.org/v-open-de-rapidas-de-navidad-diagonal-alcorcon',
      },
    ]);
  });

  it('parses real torneosdeajedrez.org aterrizaje-mes list items with chess-results IDs', () => {
    const html = `
      <section class="aterrizaje-mes" id="mes-2027-01">
        <h2>Enero de 2027</h2>
        <ul>
          <li><a href="../../../torneos/52-abierto-ciudad-de-sevilla-cr-1487151/">52 Abierto Ciudad de Sevilla</a> · <time datetime="2027-01-08">8–16 ene 2027</time> · Sevilla, España · Clásico · FIDE</li>
        </ul>
      </section>
    `;
    expect(parseTorneosDeAjedrezHtml(html, 'https://torneosdeajedrez.org/torneos/fide/pais-espana/')).toEqual([
      {
        title: '52 Abierto Ciudad de Sevilla',
        city: 'Sevilla',
        dateStart: '2027-01-08',
        url: 'https://torneosdeajedrez.org/torneos/52-abierto-ciudad-de-sevilla-cr-1487151/',
        chessResultsUrl: 'https://chess-results.com/tnr1487151.aspx',
      },
    ]);
  });

  it('extracts Schema.org JSON-LD @graph Event entries and rejects drive.google.com URLs', () => {
    const html = `
      <html><head>
        <script type="application/ld+json">${JSON.stringify({
          '@context': 'https://schema.org',
          '@graph': [
            { '@type': 'Organization', name: 'Torneos' },
            {
              '@type': 'Event',
              name: 'Open de Porto',
              startDate: '2027-08-10T09:00:00+01:00',
              location: { '@type': 'Place', address: { addressLocality: 'Porto' } },
              url: 'https://openporto.pt',
              sameAs: ['https://chess-results.com/tnr999999.aspx'],
            },
            {
              '@type': 'SportsEvent',
              name: 'Drive Only Open',
              startDate: '2027-08-12',
              location: 'Sevilla',
              url: 'https://drive.google.com/file/d/nope/view',
            },
          ],
        })}</script>
      </head><body></body></html>
    `;
    expect(parseTorneosDeAjedrezHtml(html)).toEqual([
      {
        title: 'Open de Porto',
        city: 'Porto',
        dateStart: '2027-08-10',
        url: 'https://openporto.pt/',
        chessResultsUrl: 'https://chess-results.com/tnr999999.aspx',
      },
      {
        title: 'Drive Only Open',
        city: 'Sevilla',
        dateStart: '2027-08-12',
        url: null,
        chessResultsUrl: null,
      },
    ]);
  });

  it('falls back to HTML card/row extraction when JSON-LD is absent', () => {
    const html = `
      <article>
        <a href="https://drive.google.com/file/d/bad/view">Open Malaga</a>
        <span>2027-10-05</span>
        <a href="https://s1.chess-results.com/tnr555555.aspx">Chess-Results</a>
      </article>
    `;
    expect(parseTorneosDeAjedrezHtml(html)).toEqual([
      {
        title: 'Open Malaga',
        city: '',
        dateStart: '2027-10-05',
        url: 'https://s1.chess-results.com/tnr555555.aspx',
        chessResultsUrl: 'https://s1.chess-results.com/tnr555555.aspx',
      },
    ]);
  });
});

describe('geocode helpers and createGeocoder', () => {
  it('normalizes cache keys and rejects placeholder/unusable city strings', () => {
    expect(geocodeCacheKey('es', 'Ávila')).toBe('ES|avila');
    expect(isUsableCity('Various')).toBe(false);
    expect(isUsableCity('Clubes')).toBe(false);
    expect(isUsableCity('')).toBe(false);
    expect(isUsableCity('online')).toBe(false);
    expect(isUsableCity('Por confirmar')).toBe(false);
    expect(isUsableCity('A')).toBe(false);
    expect(isUsableCity('Oñati')).toBe(true);
  });

  it('serves cached hits without calling fetchFn', async () => {
    const dir = makeTempDir();
    const cachePath = path.join(dir, 'geocode-cache.json');
    fs.writeFileSync(
      cachePath,
      JSON.stringify({
        'FR|pau': { lat: 43.2951, lng: -0.3708, checked_at: '2026-12-01T00:00:00.000Z' },
      }),
    );
    const fetchFn = vi.fn();
    const geocoder = createGeocoder({ cachePath, fetchFn, minDelayMs: 0 });
    expect(await geocoder.resolve('FR', 'Pau')).toEqual({ lat: 43.2951, lng: -0.3708 });
    expect(fetchFn).not.toHaveBeenCalled();
    expect(geocoder.stats()).toEqual({ hits: 1, fetched: 0, misses: 0, skippedBadCity: 0 });
  });

  it('queries Nominatim with countrycodes and User-Agent, saves atomically, and skips bad cities', async () => {
    const dir = makeTempDir();
    const cachePath = path.join(dir, 'nested', 'geocode-cache.json');
    const fetchFn = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => [{ lat: '51.5074', lon: '-0.1278', display_name: 'London, UK' }],
    }));
    const geocoder = createGeocoder({ cachePath, fetchFn, minDelayMs: 0 });

    expect(await geocoder.resolve('ES', 'Various')).toBeNull();
    expect(await geocoder.resolve('ES', 'Clubes')).toBeNull();
    expect(await geocoder.resolve('ES', '')).toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();

    const coords = await geocoder.resolve('GB', 'London', 'ENG');
    expect(coords).toEqual({ lat: 51.5074, lng: -0.1278 });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [calledUrl, calledOpts] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(calledUrl).toContain('countrycodes=gb');
    expect(calledUrl).toContain('q=London');
    expect(calledUrl).not.toContain('ENG');
    expect((calledOpts.headers as Record<string, string>)['User-Agent']).toBe(DEFAULT_NOMINATIM_UA);

    geocoder.save();
    const saved = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    expect(saved['GB|london']).toMatchObject({
      lat: 51.5074,
      lng: -0.1278,
      display_name: 'London, UK',
    });
    expect(geocoder.stats()).toEqual({ hits: 0, fetched: 1, misses: 0, skippedBadCity: 3 });
  });

  it('caches negative misses with TTL and retries after expiry without poisoning on 429', async () => {
    const dir = makeTempDir();
    const cachePath = path.join(dir, 'geocode-cache.json');
    let clock = Date.parse('2026-12-01T00:00:00.000Z');
    let mode: '429' | 'empty' | 'hit' = '429';
    const fetchFn = vi.fn(async () => {
      if (mode === '429') return { ok: false, status: 429, json: async () => [] };
      if (mode === 'empty') return { ok: true, status: 200, json: async () => [] };
      return { ok: true, status: 200, json: async () => [{ lat: '45.0703', lon: '7.6869' }] };
    });

    const geocoder = createGeocoder({
      cachePath,
      fetchFn,
      minDelayMs: 0,
      missTtlDays: 14,
      now: () => clock,
    });

    // Transient 429 does NOT poison cache
    expect(await geocoder.resolve('IT', 'Torino')).toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Next call retries because 429 was not cached
    mode = 'empty';
    expect(await geocoder.resolve('IT', 'Torino')).toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(2);

    // Within 14-day TTL, empty miss is skipped
    clock += 10 * 86_400_000;
    mode = 'hit';
    expect(await geocoder.resolve('IT', 'Torino')).toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(2);

    // After 14-day TTL expires, retry runs and resolves
    clock += 5 * 86_400_000;
    expect(await geocoder.resolve('IT', 'Torino')).toEqual({ lat: 45.0703, lng: 7.6869 });
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it('enforces minDelayMs spacing across concurrent resolve() calls, dedupes in-flight keys, strips département prefix, and ignores empty coords', async () => {
    const dir = makeTempDir();
    const cachePath = path.join(dir, 'geocode-cache.json');
    const timestamps: number[] = [];
    const urls: string[] = [];
    const fetchFn = vi.fn(async (url: string, opts?: RequestInit) => {
      timestamps.push(Date.now());
      urls.push(url);
      expect(opts?.signal).toBeDefined();
      if (url.includes('EmptyCity')) {
        return { ok: true, status: 200, json: async () => [{ lat: '', lon: '2.3' }] };
      }
      return { ok: true, status: 200, json: async () => [{ lat: '43.2951', lon: '-0.3708' }] };
    });

    const geocoder = createGeocoder({ cachePath, fetchFn, minDelayMs: 40 });
    const [pau1, pau2, bayonne, empty] = await Promise.all([
      geocoder.resolve('FR', 'Pau', '64 - Pyrénées-Atlantiques'),
      geocoder.resolve('FR', 'Pau', '64 - Pyrénées-Atlantiques'),
      geocoder.resolve('FR', 'Bayonne'),
      geocoder.resolve('FR', 'EmptyCity'),
    ]);

    expect(pau1).toEqual({ lat: 43.2951, lng: -0.3708 });
    expect(pau2).toEqual({ lat: 43.2951, lng: -0.3708 });
    expect(bayonne).toEqual({ lat: 43.2951, lng: -0.3708 });
    expect(empty).toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(decodeURIComponent(urls[0])).toContain('q=Pau, Pyrénées-Atlantiques');
    expect(decodeURIComponent(urls[0])).not.toContain('64 -');
    expect(timestamps[1] - timestamps[0]).toBeGreaterThanOrEqual(30);
    expect(timestamps[2] - timestamps[1]).toBeGreaterThanOrEqual(30);
  });

  it('does not poison negative-miss cache on transient 403, 408, 5xx, or network throws', async () => {
    const dir = makeTempDir();
    const cachePath = path.join(dir, 'geocode-cache.json');
    const responses: Array<'throw' | number> = ['throw', 403, 408, 503, 200];
    let idx = 0;
    const fetchFn = vi.fn(async () => {
      const next = responses[idx++];
      if (next === 'throw') throw new Error('ECONNRESET');
      if (next === 200) {
        return { ok: true, status: 200, json: async () => [{ lat: '43.5', lon: '-1.5' }] };
      }
      return { ok: false, status: next, json: async () => [] };
    });

    const geocoder = createGeocoder({ cachePath, fetchFn, minDelayMs: 0 });
    expect(await geocoder.resolve('FR', 'Biarritz')).toBeNull();
    expect(await geocoder.resolve('FR', 'Biarritz')).toBeNull();
    expect(await geocoder.resolve('FR', 'Biarritz')).toBeNull();
    expect(await geocoder.resolve('FR', 'Biarritz')).toBeNull();
    expect(await geocoder.resolve('FR', 'Biarritz')).toEqual({ lat: 43.5, lng: -1.5 });
    expect(fetchFn).toHaveBeenCalledTimes(5);
  });
});
