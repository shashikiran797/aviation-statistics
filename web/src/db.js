// DuckDB-WASM: queries Parquet over HTTP range requests, entirely in the browser.
import { duckdb, duckdbBundle } from "./libs.js";

const SMALL = /^dim_|_yearly$/;

/** `onProgress(bytesLoaded, bytesTotal)` reports the engine (.wasm) download, the bulk of a first visit. */
export async function openDb(baseUrl, tables, onProgress) {
  const bundle = await duckdbBundle();
  // same-origin worker when vendored; a cross-origin CDN worker must be wrapped in a blob that importScripts() it
  const workerUrl = bundle.vendored ? bundle.mainWorker : URL.createObjectURL(new Blob([`importScripts("${bundle.mainWorker}");`], { type: "text/javascript" }));
  const db = new duckdb.AsyncDuckDB(new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING), new Worker(workerUrl));
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker, (p) => onProgress?.(p.bytesLoaded, p.bytesTotal));
  if (!bundle.vendored) URL.revokeObjectURL(workerUrl);
  const conn = await db.connect();
  // Parquet support is a DuckDB extension that is otherwise downloaded from extensions.duckdb.org at runtime
  if (bundle.vendored) await conn.query(`SET custom_extension_repository = '${bundle.extensionRepo}'`);
  const viewed = new Set();
  const urlOf = (file) => new URL(`${baseUrl}/${file}`, location.href).href;
  const attach = async (names) => {
    const fresh = names.filter((t) => !viewed.has(t));
    fresh.forEach((t) => viewed.add(t));
    // Dimensions and yearly facts are a few KB each: one request for the whole file, all at once, beats DuckDB asking for
    // the size and then the bytes of each in turn. The larger facts stay on range requests.
    const whole = new Map(await Promise.all(fresh.filter((t) => SMALL.test(t)).map(async (t) => {
      const res = await fetch(urlOf(`${t}.parquet`));
      if (!res.ok) throw new Error(`${t}.parquet: ${res.status}`);
      return [t, new Uint8Array(await res.arrayBuffer())];
    })));
    for (const t of fresh) {
      const file = `${t}.parquet`;
      if (whole.has(t)) await db.registerFileBuffer(file, whole.get(t));
      else await db.registerFileURL(file, urlOf(file), duckdb.DuckDBDataProtocol.HTTP, false);
      await conn.query(`CREATE VIEW ${t} AS SELECT * FROM parquet_scan('${file}')`);
    }
  };
  await attach(tables);
  const registered = new Set(tables.map((t) => `${t}.parquet`));
  return {
    /** Create views for more tables later (a chart link opens with only its own star schema). */
    attach,
    /** Register another parquet file lazily (fetched by range requests only when queried). */
    async register(file) {
      if (registered.has(file)) return;
      registered.add(file);
      await db.registerFileURL(file, urlOf(file), duckdb.DuckDBDataProtocol.HTTP, false);
    },
    async query(sql) {
      const table = await conn.query(sql);
      const cols = table.schema.fields.map((f) => f.name);
      const rows = table.toArray().map((r) => {
        const o = {};
        for (const c of cols) {
          let v = r[c];
          if (typeof v === "bigint") v = Number(v);
          o[c] = v;
        }
        return o;
      });
      return { cols, rows };
    },
  };
}
