// Shared ledger store on Supabase, with the same small API the page already used
// (doc(path).onSnapshot/get/set/update/delete, collection(c).orderBy().limit().onSnapshot/add).
// The publishable key below is meant to be public: what it can do is set by the
// database's row-level security (read/write the wagon_docs table only).
(() => {
  const SUPABASE_URL = "https://rzewdruxnfblgbtrdpru.supabase.co";
  const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJ6ZXdkcnV4bmZibGdidHJkcHJ1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU1ODMxNjQsImV4cCI6MjExMTE1OTE2NH0.iaWoZlVv3IFLsC3z4dozv3Z8TNn1JQm_q7lk6CAyCYQ";
  const TABLE = "wagon_docs";

  const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
  const isObj = (x) => x && typeof x === "object" && !Array.isArray(x);
  const deep = (a, b) => { const o = { ...(a || {}) }; for (const k in b) o[k] = isObj(b[k]) && isObj(o[k]) ? deep(o[k], b[k]) : clone(b[k]); return o; };
  const err = (code, e) => { const x = new Error(code); x.code = code; x.cause = e; return x; };
  const key = (c, id) => c + "/" + id;
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

  window.wagonDb = async function () {
    if (!window.supabase?.createClient) return null;
    const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } });
    const store = new Map(); // "coll/id" -> data
    const subs = new Set();
    let loaded = false;

    const fire = (l) => {
      if (!loaded) return;
      if (l.doc) { const d = store.get(l.path); l.fn({ exists: d !== undefined, id: l.path.split("/").pop(), data: () => clone(d), metadata: { fromCache: false } }); return; }
      let docs = [...store.entries()].filter(([k]) => k.startsWith(l.path + "/"));
      if (l.ord) docs.sort((a, b) => { const x = a[1][l.ord], y = b[1][l.ord]; const c = x < y ? -1 : x > y ? 1 : 0; return l.dir === "desc" ? -c : c; });
      if (l.lim) docs = docs.slice(0, l.lim);
      l.fn({ docs: docs.map(([k, d]) => ({ id: k.slice(l.path.length + 1), exists: true, data: () => clone(d) })), metadata: { fromCache: false } });
    };
    let nt = null;
    const notify = () => { clearTimeout(nt); nt = setTimeout(() => subs.forEach(fire), 0); };

    async function reload() {
      const { data, error } = await sb.from(TABLE).select("coll,id,data").limit(5000);
      if (error) throw err("unavailable", error);
      store.clear();
      data.forEach((r) => store.set(key(r.coll, r.id), r.data));
      loaded = true; notify();
    }
    await reload();

    sb.channel("wagon-ledger")
      .on("postgres_changes", { event: "*", schema: "public", table: TABLE }, (p) => {
        if (p.eventType === "DELETE") { if (p.old?.coll) store.delete(key(p.old.coll, p.old.id)); }
        else if (p.new?.coll) store.set(key(p.new.coll, p.new.id), p.new.data);
        notify();
      })
      .subscribe((status) => { if (status === "SUBSCRIBED") reload().catch(() => {}); });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) reload().catch(() => {}); });

    const listen = (l) => { subs.add(l); setTimeout(() => subs.has(l) && fire(l), 0); return () => subs.delete(l); };
    const split = (path) => { const i = path.indexOf("/"); return [path.slice(0, i), path.slice(i + 1)]; };
    const doc = (path) => {
      const [c, id] = split(path);
      return { id, path,
        onSnapshot: (fn) => listen({ doc: true, path, fn }),
        async get() { const d = store.get(path); return { exists: d !== undefined, data: () => clone(d) }; },
        async set(d) {
          const { error } = await sb.from(TABLE).upsert({ coll: c, id, data: d });
          if (error) throw err("unavailable", error);
          store.set(path, clone(d)); notify();
        },
        async update(patch) {
          const { error } = await sb.rpc("wagon_doc_update", { p_coll: c, p_id: id, p_patch: patch });
          if (error) throw err(/not_found/.test(error.message || "") ? "invalid_argument" : "unavailable", error);
          if (store.has(path)) { store.set(path, deep(store.get(path), patch)); notify(); }
        },
        async delete() {
          const { error } = await sb.from(TABLE).delete().eq("coll", c).eq("id", id);
          if (error) throw err("unavailable", error);
          store.delete(path); notify();
        } };
    };
    const query = (path, ord, dir, lim) => ({
      orderBy: (f, d) => query(path, f, d, lim), limit: (k) => query(path, ord, dir, k),
      onSnapshot: (fn) => listen({ path, ord, dir, lim, fn }),
      async add(d) { const ref = doc(path + "/" + newId()); await ref.set(d); return ref; },
      doc: (id) => doc(path + "/" + id) });
    return { doc, collection: (c) => query(c) };
  };
})();
