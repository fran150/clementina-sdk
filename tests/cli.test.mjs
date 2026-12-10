import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {cp,mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {loadProject} from '@clementina/project/node';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {executeCommand,runCli} from '../packages/cli/dist/index.js';
const bin=new URL('../packages/cli/bin/clementina.mjs',import.meta.url);
const run=(...args)=>spawnSync(process.execPath,[bin.pathname,...args],{encoding:'utf8'});
const hasTools=['ca65','ld65','ar65'].every(t=>spawnSync(t,[t==='ar65'?'V':'--version'],{stdio:'ignore'}).status===0);
test('CLI commands validate the example through shared APIs',async()=>{
 for(const args of [
  ['project','validate','examples/minimal-game'],
  ['asset','validate','examples/minimal-game/assets/palettes/main.palette.json'],
  ['sprite','validate','examples/minimal-game/assets/shapes/player_1.shape.json'],
  ['animation','validate','examples/minimal-game/assets/animations/player_idle.animation.json'],
  ['doctor'],
 ]){const r=run(...args,'--json');assert.equal(r.status,0,r.stderr);assert.equal(JSON.parse(r.stdout).ok,true);}
});
test('CLI failures have predictable exit codes and JSON-only stdout',()=>{
 for(const [args,status,code] of [
  [['asset','validate','missing.json'],1,'asset.io'],
  [['asset','validate','package.json'],1,'asset.format'],
  [['project','validate','missing'],1,'project.io'],
  [['sprite','validate'],2,'cli.usage'],
  [['doctor','extra'],2,'cli.usage'],
  [['build','one','two'],2,'cli.usage'],
  [['build','examples/minimal-game'],1,'build.configuration'],
  [['run','--port','70000'],2,'cli.usage'],
 ]){const r=run(...args,'--json');assert.equal(r.status,status);assert.equal(r.stderr,'');assert.equal(JSON.parse(r.stdout).diagnostics[0].code,code);}
});
test('doctor reports tool readiness and strict mode fails on missing capabilities',async()=>{
 const calls=[];
 const dependencies={
  buildProject:async()=>assert.fail('doctor must not build'),
  startEmulatorProcess:async()=>assert.fail('doctor must not start the emulator'),
  probeTool:async(name,command,cwd)=>{calls.push({name,command,cwd});return name==='ar65'?{found:false,detail:'not installed'}:{found:true,path:'/tools/'+name};},
 };
 const advisory=await executeCommand(['doctor','--emulator','/tools/automation'],'/workspace',dependencies);
 assert.equal(advisory.ok,true);assert.equal(advisory.exitCode,0);
 assert.deepEqual(advisory.diagnostics.map(d=>[d.code,d.severity]),[['doctor.ar65','warning']]);
 assert.equal(advisory.data.tools.emulator.path,'/tools/emulator');
 assert.deepEqual(calls.map(c=>c.command),['ca65','ld65','ar65','/tools/automation']);
 const strict=await executeCommand(['doctor','--strict'],'/workspace',dependencies);
 assert.equal(strict.ok,false);assert.equal(strict.exitCode,1);
 assert.deepEqual(strict.diagnostics.map(d=>[d.code,d.severity]),[['doctor.ar65','error']]);
});
test('run composes project build, owned emulator lifecycle, and the BOOT.BAS launch',async()=>{
 const plan={format:'clementina-load-plan',version:1,steps:[{kind:'prg',path:'GAME.PRG',loadAddress:0x6000,length:1,runAddress:0x6000}]};
 const state={cycles:'1',pc:0x6000,a:0,x:0,y:0,sp:0xff,p:0x30,paused:false,running:true,stopReason:'running',instructionBoundary:true};
 let buildRoot,options,launched,resolveExit,closed=0;
 const exited=new Promise(resolve=>resolveExit=resolve);
 const emulator={endpoint:'http://127.0.0.1:1234/v1',pid:42,exited,client:{launchBoot:async (...args)=>(launched=args,state)},close:async()=>{closed++;const value={code:0,signal:null};resolveExit(value);return value;}};
 const result=await executeCommand(['run','game','--emulator','/tools/emulator','--port','6503'],'/workspace',{
  buildProject:async root=>{buildRoot=root;return {ok:true,value:{sdRoot:'build/sd',diagnostics:[],loadPlan:plan,assembly:{entryAddress:0x6000},files:[]},diagnostics:[]}},
  startEmulatorProcess:async value=>(options=value,emulator),
 });
 assert.equal(result.ok,true);assert.equal(result.session.emulator,emulator);assert.deepEqual(launched,[]);
 assert.equal(buildRoot,'/workspace/game');assert.deepEqual(options,{executable:'/tools/emulator',sdRoot:'/workspace/game/build/sd',port:6503});
 assert.deepEqual(result.data,{endpoint:emulator.endpoint,pid:42,assembly:{entryAddress:0x6000}});
 await result.session.emulator.close();assert.equal(closed,1);
});
test('build and run compose a BASIC project through the same parts contract',async()=>{
 const basicBuild={sdRoot:'build/sd',diagnostics:[],loadPlan:{format:'clementina-load-plan',version:1,steps:[{kind:'basic',path:'GAME.BAS',length:2}]},
  basic:{source:'main.cbas',artifact:'build/sd/GAME.BAS',bytes:Uint8Array.of(0,0),lines:0},
  files:[{kind:'basic',path:'build/sd/GAME.BAS',length:2},{kind:'bootstrap',path:'build/boot.cbas',length:0},{kind:'boot',path:'build/sd/BOOT.BAS',length:0},{kind:'load-plan',path:'build/load-plan.json',length:0},{kind:'memory-layout',path:'build/memory-layout.json',length:0}]};
 const built=await executeCommand(['build','game'],'/workspace',{buildProject:async()=>({ok:true,value:basicBuild,diagnostics:[]})});
 assert.equal(built.ok,true);
 assert.deepEqual(built.data,{sdRoot:'build/sd',loadPlan:'build/load-plan.json',bootstrap:'build/boot.cbas',memoryLayout:'build/memory-layout.json',basic:{program:'build/sd/GAME.BAS',lines:0}});

 const state={cycles:'1',pc:0,a:0,x:0,y:0,sp:0xff,p:0x30,paused:false,running:true,stopReason:'running',instructionBoundary:true};
 let launched,resolveExit;
 const exited=new Promise(resolve=>resolveExit=resolve);
 const emulator={endpoint:'http://127.0.0.1:1234/v1',pid:7,exited,client:{launchBoot:async (...args)=>(launched=args,state)},close:async()=>{const value={code:0,signal:null};resolveExit(value);return value;}};
 const ran=await executeCommand(['run','game'],'/workspace',{
  buildProject:async()=>({ok:true,value:basicBuild,diagnostics:[]}),
  startEmulatorProcess:async()=>emulator,
 });
 assert.equal(ran.ok,true);assert.deepEqual(launched,[]);
 assert.deepEqual(ran.data,{endpoint:emulator.endpoint,pid:7,basic:{program:'build/sd/GAME.BAS'}});
 await ran.session.emulator.close();
});
test('wrong asset kind is rejected and help documents reference scope',async()=>{
 assert.equal((await executeCommand(['animation','validate','examples/minimal-game/assets/shapes/player_1.shape.json'])).exitCode,1);
 const output=[];assert.equal(await runCli(['--help'],{stdout:t=>output.push(t),stderr:t=>assert.fail(t)}),0);
 assert.match(output.join(''),/project validate for references/);
});
test('basic compile writes the ROM LOAD format through the shared tokenizer',async()=>{
 const root=await mkdtemp(join(tmpdir(),'clementina-basic-cli-'));
 await writeFile(join(root,'main.cbas'),'10 PRINT "HELLO"\n20 END\n');
 const result=await executeCommand(['basic','compile','main.cbas','game.bas'],root);
 assert.equal(result.ok,true,JSON.stringify(result.diagnostics));
 assert.deepEqual(result.data,{source:'main.cbas',output:'game.bas',bytes:22,lines:2});
 assert.deepEqual(Array.from((await readFile(join(root,'game.bas'))).slice(-2)),[0,0]);
});
test('project import turns a Studio session into a validating assembly project',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'clementina-import-'));
 const target=join(dir,'game');
 const r=run('project','import','tests/fixtures/studio-v2.json',target,'--name','Imported','--json');
 assert.equal(r.status,0,r.stdout+r.stderr);
 const out=JSON.parse(r.stdout);assert.equal(out.ok,true);assert.equal(out.data.manifest.name,'Imported');
 for(const path of Object.values(out.data.manifest.assets).flat())assert.match(path,/^assets\/[a-z-]+\/[A-Za-z0-9._-]+\.json$/);
 assert.match(await readFile(join(target,'src/main.s'),'utf8'),/game_start/);
 assert.match(await readFile(join(target,'link.cfg'),'utf8'),/ZEROPAGE/);
 assert.match(await readFile(join(target,'link.cfg'),'utf8'),/ZP: start=\$40, size=\$A0,/,'zero page stays below the system\'s $E0-$FF');
 assert.equal(run('project','validate',target,'--json').status,0);
 // The fixture has no Builder settings; the starter main.s still needs assets.inc.
 assert.deepEqual(out.data.manifest.build.assets,{slots:[],include:[]});
 if(hasTools){const built=run('build',target,'--json');assert.equal(built.status,0,built.stdout+built.stderr);}
 const again=run('project','import','tests/fixtures/studio-v2.json',target,'--json');
 assert.equal(again.status,1);assert.equal(JSON.parse(again.stdout).diagnostics[0].code,'project.import.exists');
 assert.equal(run('project','import','tests/fixtures/studio-v2.json','--json').status,2);
 const bad=run('project','import','package.json',join(dir,'bad'),'--json');
 assert.equal(bad.status,1);assert.equal(JSON.parse(bad.stdout).diagnostics[0].code,'project.import.studio');
});
test('new writes the embedded starter, with both program parts, that validates and refuses to overwrite',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'clementina-new-'));
 const star=join(dir,'star-game');
 const r=run('new',star,'--json');
 assert.equal(r.status,0,r.stdout+r.stderr);
 const out=JSON.parse(r.stdout);
 assert.deepEqual([out.ok,out.data.name,out.data.directory],[true,'star-game',star]);
 assert.match(await readFile(join(star,'src/main.cbas'),'utf8'),/SYS \$7000/);
 assert.match(await readFile(join(star,'src/hello.s'),'utf8'),/^hello:/m);
 assert.match(await readFile(join(star,'clementina.yaml'),'utf8'),/^name: star-game$/m);
 assert.equal(run('project','validate',star,'--json').status,0);
 const again=run('new',star,'--json');
 assert.equal(again.status,1);assert.equal(JSON.parse(again.stdout).diagnostics[0].code,'project.new.exists');
 const named=join(dir,'named');
 await mkdir(named);
 const made=run('new',named,'--name','Ruben\'s Underworld: "1"');
 assert.equal(made.status,0,made.stdout+made.stderr);
 assert.equal(made.stdout,`Created ${named}.\n`);
 const loaded=await loadProject(named);
 assert.equal(loaded.ok,true,JSON.stringify(loaded.diagnostics));
 assert.equal(loaded.value.manifest.name,'Ruben\'s Underworld: "1"');
 assert.equal(loaded.value.manifest.program.entry,'src/main.cbas');
 assert.equal(loaded.value.manifest.build.assembly.entrySymbol,'hello');
 assert.equal(loaded.value.manifest.build.basic.memoryTop,0x7000);
 if(hasTools){
  const built=run('build',named,'--json');assert.equal(built.status,0,built.stdout+built.stderr);
  // The assembly sits above BASIC's lowered top, so the layout has no overlap.
  assert.deepEqual(JSON.parse(built.stdout).diagnostics,[]);
 }
 for(const [args,status,code] of [
  [['new'],2,'cli.usage'],
  [['new','a','b'],2,'cli.usage'],
  [['new',join(dir,'x'),'--template','basic'],2,'cli.usage'],
  [['new',join(dir,'x'),'--name','a'.repeat(81)],1,'project.new.name'],
 ]){const f=run(...args,'--json');assert.equal(f.status,status,f.stdout);assert.equal(JSON.parse(f.stdout).diagnostics[0].code,code);}
 const {help}=await import('../packages/cli/dist/index.js');
 assert.match(help,/new <directory> \[--name <name>\]/);
});
test('check runs smoke and code checks through an owned emulator and reports failures as diagnostics',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'clementina-check-'));
 const root=join(dir,'game');
 // BASIC only, so the build needs no cc65.
 await cp(new URL('fixtures/basic-only/',import.meta.url),root,{recursive:true});
 await writeFile(join(root,'checks/code.json'),JSON.stringify({format:'clementina-code-check',version:1,settleCycles:10,memory:[{address:0x200,bytes:[42]},{address:0x201,bytes:[7],phase:'after'}]}));
 const start=65664,columns=40; // specs/video.json OV_NT and overlay.columns
 const screen=async rows=>{
  const image=Buffer.alloc(68944);
  image.set(await readFile(join(root,'build/sd/asset-palette.bin')),256);
  rows.forEach((text,row)=>image.write(text,start+row*columns,'ascii'));
  return [...image];
 };
 let typed='',closed=0,memory=[42];
 const dependencies={
  buildProject:(await import('@clementina/build')).buildProject,
  startEmulatorProcess:async options=>{assert.equal(options.executable,'/tools/automation');return{
   client:{
    launchBoot:async()=>({}),pause:async()=>({}),
    step:async()=>({pc:0x1234,cycles:'10'}),
    video:async()=>screen(typed?['CATCH THE STAR','CAUGHT! SCORE 1']:['CATCH THE STAR','PRESS A TO CATCH IT']),
    input:async bytes=>{typed=String.fromCharCode(...bytes);},
    readMemory:async(address)=>address===0x200?memory:[7],
   },
   close:async()=>{closed++;},
  };},
 };
 const passed=await executeCommand(['check',root,'--emulator','/tools/automation'],dir,dependencies);
 assert.equal(passed.ok,true,JSON.stringify(passed.diagnostics));
 assert.equal(typed,'A');assert.equal(closed,1);
 assert.match(passed.message,/^Checks passed for /);
 assert.match(passed.message,/CPU: PC=\$1234/);
 assert.match(passed.message,/After input:\n  CATCH THE STAR\n  CAUGHT! SCORE 1/);
 const report=JSON.parse(await readFile(join(root,'build/inspection/report.json'),'utf8'));
 assert.deepEqual([report.checks.loadedPalette.found,report.checks.afterText.found,report.checks.memory.length],[true,true,2]);
 assert.equal((await readFile(join(root,'build/inspection/after.video.bin'))).length,68944);
 typed='';memory=[41];
 const failed=await executeCommand(['check',root,'--emulator','/tools/automation'],dir,dependencies);
 assert.equal(failed.exitCode,1);assert.equal(closed,2);
 assert.deepEqual(failed.diagnostics.map(d=>d.code),['check.memory']);
 assert.match(failed.diagnostics[0].message,/\$0200 \(before\): expected 2A, found 29/);
 // A first screen with no text: beforeText is optional.
 const smoke=JSON.parse(await readFile(join(root,'checks/smoke.json'),'utf8'));delete smoke.beforeText;
 await writeFile(join(root,'checks/smoke.json'),JSON.stringify(smoke));
 typed='';memory=[42];
 const noBefore=await executeCommand(['check',root,'--emulator','/tools/automation'],dir,dependencies);
 assert.equal(noBefore.ok,true,JSON.stringify(noBefore.diagnostics));
 const noBeforeReport=JSON.parse(await readFile(join(root,'build/inspection/report.json'),'utf8'));
 assert.deepEqual(['beforeText' in noBeforeReport.checks,noBeforeReport.checks.afterText.found],[false,true]);
 await writeFile(join(root,'checks/smoke.json'),JSON.stringify({...smoke,beforeText:''}));
 assert.deepEqual((await executeCommand(['check',root],dir,dependencies)).diagnostics.map(d=>d.code),['check.smoke']);
 await writeFile(join(root,'checks/smoke.json'),'{"settleCycles":0}');
 const bad=await executeCommand(['check',root],dir,dependencies);
 assert.deepEqual([bad.exitCode,bad.diagnostics[0].code],[1,'check.smoke']);
 for(const args of [['check','a','b'],['check','--renderer'],['debug',root],['debug','--line','0'],['debug','--line','2','--memory','$10000:1'],['debug','--line','2','--memory','512']]){
  assert.equal((await executeCommand(args,dir,dependencies)).exitCode,2,args.join(' '));
 }
});
test('check mirrors the video sizes in specs',async()=>{
 const {overlayRows}=await import('../packages/cli/dist/index.js');
 const video=JSON.parse(await readFile('specs/video.json','utf8'));
 const map=JSON.parse(await readFile('specs/mia-ram-map.json','utf8'));
 const size=map.blocks.find(b=>b.name==='VIDEO').size;
 const ov=video.regions.find(r=>r.name==='OV_NT');
 assert.equal(ov.size,video.overlay.columns*video.overlay.rows);
 const image=Array(size).fill(32);image[ov.start]=65;image[ov.start+ov.size-1]=90;
 const rows=overlayRows(image);
 assert.equal(rows.length,video.overlay.rows);assert.equal(rows[0],'A');assert.equal(rows.at(-1),' '.repeat(video.overlay.columns-1)+'Z');
 assert.throws(()=>overlayRows(Array(size-1).fill(0)),/expected/);
 const {DISPLAY}=await import('../packages/cli/dist/check.js');
 assert.deepEqual(DISPLAY,{width:video.display.width,height:video.display.height});
});
test('debug stops at a source line and reports memory given in hex',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'clementina-debug-'));
 const root=join(dir,'game');
 assert.equal(run('new',root).status,0);
 let closed=0,read;
 const dependencies={
  createProjectDebugSession:async(projectRoot,options)=>{assert.equal(options.executable,'clementina-automation');return{ok:true,diagnostics:[],value:{
   build:{basic:{},files:[{kind:'load-plan',path:'build/load-plan.json'}]},endpoint:'http://127.0.0.1:1/v1',
   session:{
    setSourceBreakpoints:async(path,lines)=>lines[0]===99?[{verified:false,message:'no code on line 99'}]:[{verified:true}],
    waitForStop:async()=>({state:{stopReason:'breakpoint',pc:0xC123},frame:{name:'main.cbas:20'}}),
    readMemory:async(address,count)=>{read=[address,count];return [42,null];},
   },
   launch:async()=>({}),romWarning:async()=>undefined,close:async()=>{closed++;},
  }};},
  createHttpEmulatorClient:()=>({video:async()=>Array(68944).fill(0)}),
 };
 // No emulator chosen and none installed (an empty home): the default name.
 const env=process.env.CLEMENTINA_EMULATOR,home=process.env.CLEMENTINA_HOME;delete process.env.CLEMENTINA_EMULATOR;process.env.CLEMENTINA_HOME=dir;
 try{
  const r=await executeCommand(['debug',root,'--line','20','--memory','$0200:2'],dir,dependencies);
  assert.equal(r.ok,true,JSON.stringify(r.diagnostics));
  assert.deepEqual(read,[0x200,2]);assert.equal(closed,1);
  assert.match(r.message,/^Stopped at main\.cbas:20 \(PC=\$C123\)\.\nMemory \$0200: 2A \?\?\nReport: /);
  const report=JSON.parse(await readFile(join(root,'build/inspection/debug-report.json'),'utf8'));
  assert.equal(report.source,'src/main.cbas');assert.equal(report.video.bytes,68944);
  const missing=await executeCommand(['debug',root,'--line','99'],dir,dependencies);
  assert.deepEqual([missing.exitCode,missing.diagnostics[0].code,missing.diagnostics[0].message],[1,'debug.breakpoint','no code on line 99']);
  assert.equal(closed,2);
  // A breakpoint that never stops on another ROM says why.
  const otherRom={...dependencies,createProjectDebugSession:async(...args)=>{const created=await dependencies.createProjectDebugSession(...args);return {...created,value:{...created.value,
   romWarning:async()=>'The emulator runs ROM 9.0.0',session:{...created.value.session,waitForStop:async()=>{throw new Error('Timed out waiting for emulator to stop');}}}};}};
  const timedOut=await executeCommand(['debug',root,'--line','20'],dir,otherRom);
  assert.deepEqual([timedOut.exitCode,timedOut.diagnostics[0].code,timedOut.diagnostics[0].message],[1,'debug.rom','Timed out waiting for emulator to stop. The emulator runs ROM 9.0.0']);
  assert.equal(closed,3);
 }finally{if(env!==undefined)process.env.CLEMENTINA_EMULATOR=env;if(home!==undefined)process.env.CLEMENTINA_HOME=home;else delete process.env.CLEMENTINA_HOME;}
});

test('a tileset saved before compositions were dropped still loads, without them',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'clementina-old-tileset-'));
 await cp(new URL('../examples/minimal-game/',import.meta.url),dir,{recursive:true});
 const path=join(dir,'assets/tilesets/player.tileset.json');
 const tileset=JSON.parse(await readFile(path,'utf8'));
 tileset.authoring.compositions=[{name:'Idle',x:0,y:0,width:1,height:1}];
 await writeFile(path,JSON.stringify(tileset));
 const loaded=await loadProject(dir);
 assert.equal(loaded.ok,true,JSON.stringify(loaded.diagnostics));
 assert.equal('compositions' in loaded.value.assets.tilesets[0].authoring,false);
 assert.equal(run('asset','validate',path).status,0);
});
