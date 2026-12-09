import { MockController } from './mock';

/** Usage: ur-go-mock [--rtde 30004] [--dashboard 29999] [--primary 30011] [--stop-after <sec>]  (SIMULATED DATA ONLY) */
const arg = (n: string, d: number) => { const i = process.argv.indexOf('--' + n); return i > 0 ? Number(process.argv[i + 1]) : d; };
const m = new MockController({ rtdePort: arg('rtde', 30004), dashboardPort: arg('dashboard', 29999), primaryPort: arg('primary', 30011) });
m.start().then(() => {
  console.log(`[UR GO MOCK] SIMULATED UR5e controller. RTDE :${m.rtdePort}  Dashboard :${m.dashboardPort}  Primary(read-only) :${m.primaryPort}`);
  const stopAfter = arg('stop-after', 0);
  if (stopAfter > 0) setTimeout(() => { console.log('[UR GO MOCK] triggering simulated protective stop'); m.triggerProtectiveStop(); }, stopAfter * 1000);
});
process.on('SIGINT', () => m.stop().then(() => process.exit(0)));
