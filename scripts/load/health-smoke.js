import http from "k6/http";
import { check, sleep } from "k6";

// Run against a staging deployment first. This smoke profile intentionally
// stays below the per-IP room creation limit; do not use it as a public DDoS test.
export const options = {
  vus: 2,
  duration: "30s",
  thresholds: { http_req_failed: ["rate<0.02"], http_req_duration: ["p(95)<1500"] }
};

export default function () {
  const base = __ENV.BASE_URL || "http://localhost:8787";
  const health = http.get(`${base}/api/health`);
  check(health, { "health endpoint is ready": r => r.status === 200 && r.json("ok") === true });
  sleep(3);
}
