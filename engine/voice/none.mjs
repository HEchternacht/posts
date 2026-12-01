// voice "none" — silent. Timing is estimated from the text (estimate() in index.mjs; the script's `pace:` scales it).
export default { name: "none", async synth() { throw new Error("none never synthesizes"); } };
