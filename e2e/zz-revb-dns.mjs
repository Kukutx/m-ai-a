// The invented sites (*.example) are on this machine: for the server under review only.
import dns from "node:dns";
import { syncBuiltinESMExports } from "node:module";
const real = dns.lookup;
dns.lookup = function (host, options, cb) {
  if (typeof options === "function") [cb, options] = [options, {}];
  if (/\.example$/.test(host)) return process.nextTick(() => (options?.all ? cb(null, [{ address: "127.0.0.1", family: 4 }]) : cb(null, "127.0.0.1", 4)));
  return real.call(dns, host, options, cb);
};
syncBuiltinESMExports();
