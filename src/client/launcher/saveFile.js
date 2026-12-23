// @ts-check
/**
 * A JSON text saved where the user picks (the app's save dialog); in a browser, an ordinary download.
 * @param {string} name @param {string} text
 * @returns {Promise<string>}  the file's path; "" when the dialog was closed, or in a browser
 */
export async function saveJsonFile(name, text) {
  const bridge = window.edexoElectron;
  if (bridge && typeof bridge.saveTextFile === "function") {
    const r = await bridge.saveTextFile({ defaultName: name, text });
    if (r && r.error) throw new Error(r.error);
    return (r && r.saved && r.path) || "";
  }
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return "";
}
