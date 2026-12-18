// DuckDB-WASM: queries Parquet over HTTP range requests, entirely in the browser.
import { duckdb, duckdbBundle } from "./libs.js";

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
  const attach = async (names) => {
    for (const t of names) {
      if (viewed.has(t)) continue;
      viewed.add(t);
      const file = `${t}.parquet`;
      await db.registerFileURL(file, new URL(`${baseUrl}/${file}`, location.href).href, duckdb.DuckDBDataProtocol.HTTP, false);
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
      await db.registerFileURL(file, new URL(`${baseUrl}/${file}`, location.href).href, duckdb.DuckDBDataProtocol.HTTP, false);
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
