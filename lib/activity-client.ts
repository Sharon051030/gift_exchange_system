import { BROWSER_DATA_MODE } from "./data-mode";

export async function activityFetch(url: string, init?: RequestInit) {
  if (BROWSER_DATA_MODE) {
    const { browserActivityRequest } = await import("./browser-storage");
    return browserActivityRequest(url, init);
  }
  return fetch(url, init);
}

export function downloadLocalFile(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob),
    link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
