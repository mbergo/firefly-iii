import './env.js';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { Request, Response, NextFunction } from 'express';
import { attachLiveVoiceServer } from './ai/live.js';
import { aiRouter } from './routes/ai.js';
import { apiRouter } from './routes/api.js';
import { webRouter } from './routes/web.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

app.set('view engine', 'ejs');
app.set('views', path.join(rootDir, 'views'));

app.use(express.urlencoded({ extended: true }));
app.use(express.json({ limit: '15mb' }));
app.use(express.static(path.join(rootDir, 'public')));

app.use('/api/v1/ai', aiRouter);
app.use('/api/v1', apiRouter);
app.use('/', webRouter);

app.use((req: Request, res: Response) => {
  if (req.path.startsWith('/api/')) {
    res.status(404).json({ error: 'Endpoint not found' });
    return;
  }
  res.status(404).send(`
    <!doctype html>
    <html lang="en" class="dark">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>404 — Firefly III</title>
        <link rel="stylesheet" href="/css/firefly.css" />
      </head>
      <body style="display:flex;align-items:center;justify-content:center;min-height:100vh;padding:24px;">
        <div class="box" style="max-width:440px;width:100%;text-align:center;padding:32px;">
          <h2 style="margin-top:0;font-family:var(--ff-font-display);color:var(--ff-text);">404 &mdash; Page not found</h2>
          <p class="text-muted" style="margin-bottom:20px;">The requested route does not exist in this Firefly III instance.</p>
          <a href="/" class="btn btn-primary">Return to Dashboard</a>
        </div>
      </body>
    </html>
  `);
});

app.use((err: Error, req: Request, res: Response, _next: NextFunction) => {
  console.error('[Firefly III] Unhandled error:', err);
  if (req.path.startsWith('/api/')) {
    res.status(500).json({ error: 'Internal server error' });
    return;
  }
  res.status(500).send('Internal server error');
});

const httpServer = http.createServer(app);
attachLiveVoiceServer(httpServer);

httpServer.listen(PORT, HOST, () => {
  console.log(`Firefly III (Node.js) listening on http://${HOST}:${PORT}`);
});
