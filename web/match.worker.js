// Runs the screenshot recognition off the page's main thread, so the page stays responsive meanwhile.
import { detect } from './match.js';
let icons;
onmessage = ({ data }) => {
  if (data.icons) { icons = data.icons; return; }
  postMessage({ id: data.id, ...detect(data.img, icons, 5) });
};
