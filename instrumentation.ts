import { getBotMonitorStatus } from "@/lib/audit";

const monitorGlobal = globalThis as typeof globalThis & {
  makuopsMonitorInterval?: NodeJS.Timeout;
};

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || monitorGlobal.makuopsMonitorInterval) return;

  monitorGlobal.makuopsMonitorInterval = setInterval(() => {
    void getBotMonitorStatus().catch((error) => {
      console.error("MAKUops scheduled monitoring check failed", error);
    });
  }, 30000);
}
