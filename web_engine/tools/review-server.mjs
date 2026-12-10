import {DatabaseSync} from 'node:sqlite';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import worker from '../dist/reality-debugger-review.mjs';

// Local adapter for the D1 operations used by the Worker. Data lives in memory.
export class ReviewDatabase {
  constructor() { this.db = new DatabaseSync(':memory:'); }
  prepare(sql) {
    const db = this.db;
    function statement(args) {
      const query = () => db.prepare(sql);
      return {
        bind(...values) {return statement(values.map(v => v instanceof ArrayBuffer ? new Uint8Array(v) : v));},
        first() {return query().get(...args) ?? null;},
        all() {return {results:query().all(...args)};},
        run() {return {meta:query().run(...args)};}
      };
    }
    return statement([]);
  }
  async batch(statements) {
    this.db.exec('BEGIN');
    try {
      const results = statements.map(stmt => stmt.run());
      this.db.exec('COMMIT');
      return results;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  close() {this.db.close();}
}
export function startReviewServer(port = 0) {
  const code = randomBytes(24).toString('hex');
  const database = new ReviewDatabase();
  const env = {DB:database, RDBG_WORKSPACE_CODE:code};
  const server = createServer(async (incoming, outgoing) => {
    try {
      const origin = 'http://127.0.0.1:' + server.address().port;
      const options = {method:incoming.method, headers:incoming.headers};
      if (!['GET','HEAD'].includes(incoming.method)) Object.assign(options,{body:incoming,duplex:'half'});
      const response = await worker.fetch(new Request(new URL(incoming.url,origin),options),env);
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      outgoing.writeHead(500);
      outgoing.end('Local review request failed');
    }
  });
  server.on('close',() => database.close());
  return new Promise((resolve,reject) => {
    server.once('error',reject);
    server.listen(port,'127.0.0.1',() => resolve({server,code,url:'http://127.0.0.1:' + server.address().port}));
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const {url,code} = await startReviewServer();
  console.log('Local review, in-memory storage. Open ' + url + '/#pair=' + code);
}
