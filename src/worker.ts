import { onRequestGet as handleCalendarIcs } from '../functions/calendar.ics';

interface Env {
  ASSETS: {
    fetch(request: Request): Promise<Response>;
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.hostname === 'www.xake.app') {
      const target = new URL(url.pathname + url.search, 'https://xake.app');
      return Response.redirect(target.toString(), 301);
    }

    if (url.pathname === '/calendar.ics') {
      if (request.method === 'GET' || request.method === 'HEAD') {
        return handleCalendarIcs({ request });
      }
      return new Response('Method Not Allowed', { status: 405 });
    }

    return env.ASSETS.fetch(request);
  },
};
