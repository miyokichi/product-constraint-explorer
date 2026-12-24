"use strict";
// Each open file owns a worker. Terminating the worker cancels an in-flight
// index operation and releases the file without persistent browser storage.
let layoutIndex;
self.onmessage = async ({ data: { id, op, payload } }) => {
  try {
    let result;
    if (op === "open") {
      layoutIndex = await SpatialGDS.open(payload, (done, size) =>
        self.postMessage({ id, progress: done / size }),
      );
      result = layoutIndex.meta;
    } else if (["preview", "probe", "extract"].includes(op) && layoutIndex) {
      result = await layoutIndex[op](payload);
    } else throw Error("レイアウトを開き直してください。");
    self.postMessage({ id, result }, result.values ? [result.values.buffer] : []);
  } catch (error) {
    self.postMessage({ id, error: error.message, code: error.code });
  }
};
