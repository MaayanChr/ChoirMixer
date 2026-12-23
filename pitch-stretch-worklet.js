/* Synchronous multi-track WSOLA time stretch. All tracks use identical
   input positions and overlap weights, so relative timing is retained. */
class ChoirStretchProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.hop = Math.round(sampleRate * 0.020);
    this.search = Math.round(sampleRate * 0.012);
    this.tracks = [];
    this.length = 0;
    this.playing = false;
    this.rate = 1;
    this.pos = 0;
    this.previous = -1;
    this.grain = 0;
    this.inHop = this.hop;
    this.startFrame = 0;
    this.generation = 0;
    this.port.onmessage = ({data: m}) => {
      if (m.type === 'track') {
        this.tracks[m.index] = m.channels;
        this.length = this.tracks.reduce((length, track) => Math.max(length, track?.[0].length || 0), 0);
        this.port.postMessage({type:'track-ready',index:m.index});
      } else if (m.type === 'play') {
        this.rate = m.rate;
        this.pos = Math.max(0, Math.min(this.length, m.position * sampleRate));
        this.previous = -1;
        this.firstGrain = true;
        this.inHop = this.hop;
        this.startFrame = m.startFrame;
        this.generation = m.generation;
        this.playing = true;
      } else if (m.type === 'pause') {
        this.playing = false;
      } else if (m.type === 'rate') {
        this.rate = m.rate;
      }
    };
  }
  ref(i) {
    if (i < 0 || i >= this.length) return 0;
    let v = 0;
    for (let k=0;k<this.tracks.length;k++) {
      const t=this.tracks[k];
      if (t && i<t[0].length) v += (t[0][i]+t[1][i])*0.5;
    }
    return v;
  }
  correlation(a,b,stride) {
    let xy=0, xx=0, yy=0;
    for(let j=0;j<this.hop;j+=stride){
      const x=this.ref(a+j),y=this.ref(b+j);
      xy+=x*y;xx+=x*x;yy+=y*y;
    }
    return xx<1e-10||yy<1e-10 ? -1 : xy/Math.sqrt(xx*yy);
  }
  choose(ideal) {
    const target=Math.max(0,Math.round(ideal));
    if(this.previous<0)return target;
    const natural=this.previous+this.hop;
    // At normal speed, an exactly aligned continuation needs no search.
    if(Math.abs(natural-target)<=1)return natural;
    const lo=Math.max(0,target-this.search),hi=Math.min(this.length-1,target+this.search);
    if(hi<lo)return target;
    let best=target,bestScore=-Infinity;
    const step=Math.max(4,Math.round(sampleRate/3500)),stride=Math.max(8,Math.round(sampleRate/1800));
    const score=(x)=>this.correlation(natural,x,stride)-0.025*Math.abs(x-target)/Math.max(1,this.search);
    for(let p=lo;p<=hi;p+=step){
      const v=score(p);if(v>bestScore){bestScore=v;best=p;}
    }
    const coarse=best;
    for(let p=Math.max(lo,coarse-step);p<=Math.min(hi,coarse+step);p+=2){
      const v=score(p);if(v>bestScore){bestScore=v;best=p;}
    }
    // Silence or unrelated waveforms: keep the intended musical time.
    return bestScore>0.08?best:target;
  }
  process(_inputs, outputs) {
    const n=outputs[0]?.[0]?.length || 128;
    for (let i=0;i<n;i++) {
      if (!this.playing || currentFrame+i < this.startFrame) continue;
      if (this.pos >= this.length) {
        this.playing=false;
        this.port.postMessage({type:'ended',generation:this.generation});
        break;
      }
      if (this.inHop>=this.hop) {
        this.previous=this.firstGrain?-1:this.grain;
        this.grain=this.choose(this.pos);
        this.firstGrain=false;
        this.inHop=0;
      }
      const j=this.inHop;
      // Equal waveforms remain equal under the linear crossfade.
      const w=this.previous<0?1:0.5-0.5*Math.cos(Math.PI*(j+0.5)/this.hop);
      for(let k=0;k<outputs.length;k++){
        const track=this.tracks[k];
        if(!track)continue;
        for(let ch=0;ch<outputs[k].length;ch++){
          const a=track[ch]||track[0];
          const next=a[this.grain+j]||0;
          const prev=this.previous<0?0:(a[this.previous+this.hop+j]||0);
          outputs[k][ch][i]=prev*(1-w)+next*w;
        }
      }
      this.pos+=this.rate;
      this.inHop++;
    }
    return true;
  }
}
registerProcessor('choir-stretch', ChoirStretchProcessor);
