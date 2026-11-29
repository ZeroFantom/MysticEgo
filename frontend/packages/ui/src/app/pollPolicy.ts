// Keep normal cadence after success; bound exponential delay during outages.
export function pollDelay(interval:number,failures:number):number{
  return Math.max(interval,Math.min(60000,interval*2**Math.min(6,Math.max(0,failures))));
}
