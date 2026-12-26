// Deliberately simple screening rules. Neither assumes a cost tariff.
export function estimates(load,capW,dischargePct) {
  let length=0,longest=0,largestAtLength=0
  let step=0,episode=0,current=0
  // Join an episode across the seam. Never count more than one lap.
  const gap=load.findIndex(w=>w<=capW)
  for(let k=1;k<=load.length;k++) {
    const w=load[(gap+k)%load.length]
    const over=Math.max(0,w-capW)
    step=Math.max(step,over)
    current=over?current+over:0
    episode=Math.max(episode,current)
    length=over?length+1:0
    if(length>longest || (length===longest&&current>largestAtLength)){
      longest=length
      largestAtLength=current
    }
  }
  return {singleWh:step*25/dischargePct,episodeWh:episode*25/dischargePct,longestWh:largestAtLength*25/dischargePct}
}
