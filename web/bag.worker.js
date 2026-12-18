// Exact Clear my bag: solves bagLP() (cook.js) with HiGHS. Loaded only when Clear my bag first needs it,
// so the 4 MB solver doesn't slow down reading screenshots.
import { solveBag } from './bag.solve.js';
onmessage = async ({ data }) => postMessage({ id: data.id, ...(await solveBag(data.lp).catch((e) => ({ error: String(e.message || e) }))) });
