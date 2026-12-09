import test from 'node:test';
import assert from 'node:assert/strict';
import {cellAttr,spriteAttr,noteFrequency,compileSong,encodeBackgroundFile,encodeOverlayFile,encodeSpriteFile,encodeSongFile,encodeSoundFile} from '../packages/assets/dist/index.js';

const lead={id:'instrument:lead',wave:0x40,pulse:128,attack:0,decay:6,sustain:10,release:5,volume:200};
const cell=(tile,paletteBank=0)=>({tile,paletteBank,flipX:false,flipY:false,priority:false,chrAlt:false});

test('notes use equal temperament with A4 at 440 Hz, in sixteenths of a hertz',()=>{
  assert.equal(noteFrequency(57),7040);
  assert.equal(noteFrequency(48),4186);
  assert.equal(noteFrequency(200),0xffff);
});

test('a song compiles to one sequencer track per voice that has notes',()=>{
  // 120 BPM at four steps a beat is 3,000 samples a step.
  const song={bpm:120,stepsPerBeat:4,length:16,loopStart:4,voices:[{pan:0,notes:[{step:0,length:4,pitch:48,instrumentId:lead.id},{step:4,length:4,pitch:52,instrumentId:lead.id}]},{pan:0,notes:[]},{pan:0,notes:[]},{pan:0,notes:[]}]};
  const instrument=[3,0x40, 4,0x06,0xa5, 7,128, 6,200];
  // Each note is a 12,000-sample NOTE; the gap is a 24,000-sample REST.
  const want=[5,0, ...instrument, 1,0x5a,0x10,0xe0,0x2e,0,
    // The loop starts here, so nothing about the voice is assumed: the instrument is set again.
    ...instrument, 1,0x9a,0x14,0xe0,0x2e,0,
    2,0xc0,0x5d,0,
    // JUMP back 23 bytes from the end of its operand, to offset 17.
    8,0xe9,0xff,0xff];
  const compiled=compileSong(song,[lead]);
  assert.deepEqual(Array.from(compiled.voices[0].bytes),want);
  assert.equal(compiled.voices[0].loop,17);
  assert.deepEqual(compiled.voices.slice(1),[null,null,null]);
  assert.equal(compiled.samples,48000);
  assert.equal(compiled.loopSample,12000);
  const file=encodeSongFile(song,[lead]);
  assert.deepEqual(Array.from(file.bytes),want);
  assert.deepEqual(file.voiceOffsets,[0,null,null,null]);
});

test('song files place each voice track back to back',()=>{
  const note={step:0,length:1,pitch:48,instrumentId:lead.id};
  const song={bpm:120,stepsPerBeat:4,length:1,voices:[{pan:0,notes:[]},{pan:0,notes:[note]},{pan:0,notes:[]},{pan:0,notes:[note]}]};
  const file=encodeSongFile(song,[lead]), track=compileSong(song,[lead]).voices[1].bytes;
  assert.deepEqual(file.voiceOffsets,[null,0,null,track.length]);
  assert.equal(file.bytes.length,track.length*2);
  assert.equal(file.bytes.at(-1),0,'a song without a loop ends each track with END');
});

test('sound files hold each frame as a count and register-value pairs',()=>{
  const sound={attack:0,decay:4,sustain:0,release:2,pan:0,frames:[{freq:4000,volume:220,pulse:128,wave:0x40,gate:true},{freq:5000,volume:200,pulse:128,wave:0x40,gate:true}]};
  const file=encodeSoundFile(sound);
  assert.deepEqual(Array.from(file.bytes),[
    9, 0,0xa0, 1,0x0f, 2,128, 3,0x04, 4,0x02, 5,0x40, 6,0, 8,220, 7,3,
    3, 0,0x88, 1,0x13, 8,200,
    // The entry after the last frame releases the gate.
    1, 7,0]);
  assert.equal(file.entries,3);
  sound.frames[1].gate=false;
  assert.deepEqual(Array.from(encodeSoundFile(sound).bytes.slice(-10)),[4, 0,0x88, 1,0x13, 8,200, 7,0, 0]);
});

test('sprite files hold shapes then animations and report where each one starts',()=>{
  const hero={id:'shape:hero',name:'Hero',sprites:[{tile:1,x:-8,y:16,paletteBank:3,flipX:true,flipY:false},{tile:2,x:0,y:16,paletteBank:3,flipX:false,flipY:false}]};
  const blink={id:'shape:blink',name:'Blink',sprites:[{tile:9,x:0,y:0,paletteBank:0,flipX:false,flipY:false}]};
  const walk={id:'animation:walk',name:'Walk',frames:[{shapeId:'shape:blink',ticks:6},{shapeId:'shape:hero',ticks:4,dx:-2,dy:1,flipX:true,flipY:true}]};
  const file=encodeSpriteFile([hero,blink],[walk]);
  assert.deepEqual(Array.from(file.bytes),[
    2, 1,0xf8,0xff,0x10,0, spriteAttr(hero.sprites[0]), 2,0,0,0x10,0, spriteAttr(hero.sprites[1]),
    1, 9,0,0,0,0, spriteAttr(blink.sprites[0]),
    2, 1,6,0,0,0,0,0, 0,4,0xfe,0xff,1,0,3]);
  assert.deepEqual(file.shapes.map(s=>[s.name,s.offset,s.size]),[['Hero',0,13],['Blink',13,7]]);
  assert.deepEqual(file.animations.map(a=>[a.name,a.offset,a.size]),[['Walk',20,15]]);
  assert.throws(()=>encodeSpriteFile([hero],[walk]),/not in this sprite file/);
});

test('background files are the tiles row by row, then the attributes',()=>{
  const flipped={...cell(4,2),flipX:true};
  const bytes=encodeBackgroundFile({width:3,height:2,cells:[cell(1),cell(2),cell(3),flipped,cell(5),cell(6,1)]});
  assert.deepEqual(Array.from(bytes),[1,2,3,4,5,6, 0,0,0,cellAttr(flipped),0,cellAttr(cell(6,1))]);
});

test('overlay files are the 1,000 tiles then the 1,000 attributes',()=>{
  const cells=Array.from({length:1000},(_,i)=>cell(i&255,i%8));
  const bytes=encodeOverlayFile({cells});
  assert.equal(bytes.length,2000);
  assert.equal(bytes[999],999&255);
  assert.equal(bytes[1000+999],cellAttr(cells[999]));
});

test('an instrument plays its start frames, 1/60 s each, before its own waveform',()=>{
  const kick={...lead,id:'instrument:kick',wave:0x10,frames:[{wave:0x80,pitch:84,fixed:true},{wave:0x10,pitch:12}]};
  // 120 BPM at four steps a beat: a 4-step note is 12,000 samples; a frame is 400.
  const song={bpm:120,stepsPerBeat:4,length:4,voices:[{pan:0,notes:[{step:0,length:4,pitch:36,instrumentId:kick.id}]},{pan:0,notes:[]},{pan:0,notes:[]},{pan:0,notes:[]}]};
  const f=n=>[noteFrequency(n)&255,noteFrequency(n)>>8];
  const dur=n=>[n&255,(n>>8)&255,n>>16];
  assert.deepEqual(Array.from(compileSong(song,[kick]).voices[0].bytes),[
    5,0, 4,0x06,0xa5, 7,128, 6,200,
    3,0x80, 1,...f(84),...dur(400),   // the noise click at its own note
    3,0x10, 9,...f(48),...dur(400),   // an octave above the note, still the same attack
    9,...f(36),...dur(11200),         // the instrument's own waveform for the rest
    0]);
  // A note shorter than its frames plays only what fits.
  song.voices[0].notes[0].length=1;song.length=1;
  const short=Array.from(compileSong(song,[kick]).voices[0].bytes);
  assert.deepEqual(short.slice(-23),[3,0x80, 1,...f(84),...dur(400), 3,0x10, 9,...f(48),...dur(400), 9,...f(36),...dur(2200), 0]);
});

/** A track as [sample, opcode, ...operands] records; timed records carry their duration last. */
function decodeTrack(bytes){
  const size={0:1,1:6,2:4,3:2,4:3,5:2,6:2,7:2,8:4,9:6,10:3,11:5};
  const out=[];let at=0;
  for(let i=0;i<bytes.length;i+=size[bytes[i]]){
    const op=bytes[i],args=Array.from(bytes.slice(i+1,i+size[op]));
    out.push({at,op,offset:i,args});
    if(op===1||op===9)at+=args[2]|args[3]<<8|args[4]<<16;
    if(op===2)at+=args[0]|args[1]<<8|args[2]<<16;
  }
  return out;
}
const cutoffs=records=>records.filter(r=>r.op===11).map(r=>[r.at,r.args[0]|r.args[1]<<8]);

test('the cutoff lane holds, then glides from point to point and sets the filter as it goes',()=>{
  const bell={...lead,id:'instrument:bell',wave:0x10,filter:true};
  // 3,000 samples a step: one 48,000-sample note under a lane from 500 Hz at step 4 to 4 kHz at step 12.
  const song={bpm:120,stepsPerBeat:4,length:16,filter:{cutoff:1200,resonance:160,mode:1,sweep:[{step:4,cutoff:500},{step:12,cutoff:4000}]},
    voices:[{pan:0,notes:[{step:0,length:16,pitch:45,instrumentId:bell.id}]},{pan:0,notes:[]},{pan:0,notes:[]},{pan:0,notes:[]}]};
  const records=decodeTrack(compileSong(song,[bell]).voices[0].bytes);
  const set=cutoffs(records);
  // The song's cutoff, then the first point; three octaves over 60 frames move more than 1/32 octave a frame.
  assert.deepEqual(set.slice(0,3),[[0,1200],[12000,500],[12400,518]]);
  assert.deepEqual(set.at(-1),[36000,4000]);
  assert.equal(set.length,62);
  assert.deepEqual(set.slice(2,-1).map(([at])=>at),Array.from({length:59},(_,k)=>12400+400*k));
  assert.ok(set.slice(1).every(([,cutoff],k,all)=>!k||cutoff>all[k-1][1]),'the glide only rises');
  assert.ok(records.filter(r=>r.op===11).every(r=>r.args[2]===160&&r.args[3]===1),'resonance and mode stay the song\'s');
  // One attack: the note goes on as TIEs between the SET_FILTERs, and lasts as long as before.
  assert.deepEqual(records.filter(r=>r.op===1).map(r=>r.at),[0]);
  assert.equal(records.filter(r=>r.op===9).length,61);
  assert.equal(records.at(-1).at,48000);
});

test('the cutoff lane splits rests too, and the loop start sets the cutoff it has there',()=>{
  const bell={...lead,id:'instrument:bell',wave:0x10,filter:true};
  const song={bpm:120,stepsPerBeat:4,length:16,loopStart:8,filter:{cutoff:1200,resonance:0,mode:1,sweep:[{step:4,cutoff:500},{step:12,cutoff:4000}]},
    voices:[{pan:0,notes:[{step:0,length:2,pitch:45,instrumentId:bell.id}]},{pan:0,notes:[]},{pan:0,notes:[]},{pan:0,notes:[]}]};
  const {voices}=compileSong(song,[bell]);
  const records=decodeTrack(voices[0].bytes);
  // After the note, a rest to the end, split at each SET_FILTER.
  assert.ok(records.filter(r=>r.op===11&&r.at>6000).every(r=>{
    const before=records[records.indexOf(r)-1];return before.op===2&&before.at+(before.args[0]|before.args[1]<<8|before.args[2]<<16)===r.at;
  }));
  // The loop starts at step 8, half way up the glide: 500 * sqrt(8) Hz.
  const atLoop=records.find(r=>r.offset===voices[0].loop);
  assert.equal(atLoop.op,11);
  assert.deepEqual(cutoffs([atLoop]),[[24000,1414]]);
  assert.equal(records.filter(r=>r.op===11&&r.at===24000).length,1,'set once there, after the loop start');
  // Without points the track is as before: the cutoff at the start and at the loop start.
  delete song.filter.sweep;
  assert.deepEqual(cutoffs(decodeTrack(compileSong(song,[bell]).voices[0].bytes)),[[0,1200],[24000,1200]]);
});

test('a voice using sync, ring or the filter gets SET_MOD, and the song its filter',()=>{
  const bell={...lead,id:'instrument:bell',wave:0x10,ring:true,filter:true};
  const song={bpm:120,stepsPerBeat:4,length:4,filter:{cutoff:1200,resonance:160,mode:1},
    voices:[{pan:0,notes:[]},{pan:0,notes:[{step:0,length:4,pitch:57,instrumentId:bell.id}]},{pan:0,notes:[{step:0,length:4,pitch:45,instrumentId:lead.id}]},{pan:0,notes:[]}]};
  const {voices}=compileSong(song,[bell,lead]);
  // The first voice with notes sets the filter; SET_MOD comes with the instrument, from voice 0.
  assert.deepEqual(Array.from(voices[1].bytes.slice(0,21)),[5,0, 11,0xb0,0x04,160,1, 3,0x10, 4,0x06,0xa5, 7,128, 6,200, 10,8|16,0, 1,0x80]);
  // A voice whose instruments use none of them sends no SET_MOD and no filter.
  assert.deepEqual(Array.from(voices[2].bytes.slice(0,11)),[5,0, 3,0x40, 4,0x06,0xa5, 7,128, 6,200]);
  // Without a filter of its own, the song uses the default: low-pass at 2 kHz.
  delete song.filter;
  assert.deepEqual(Array.from(compileSong(song,[bell,lead]).voices[1].bytes.slice(2,7)),[11,2000&255,2000>>8,0,1]);
});
