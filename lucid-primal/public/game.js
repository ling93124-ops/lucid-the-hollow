import * as THREE from './vendor/three.module.js';
document.documentElement.dataset.primalModuleReady='1';

const $=id=>document.getElementById(id), status=t=>{const el=$('status');if(el)el.textContent=t;};
const profileKey='lucidPrimalProfile';
const defaults={level:1,xp:0,lucidCoins:250,hollowCoins:250,lucidDiamonds:0,selectedMonster:0,ownedMonsters:[0],ownedCosmetics:['classic'],equippedCosmetic:'classic',caveItems:{}};
let profile={...defaults};
try{profile={...defaults,...JSON.parse(localStorage.getItem(profileKey)||'{}')}}catch{}
let renderer,scene,camera,rig,world,ws,room,selfId,localAvatar;
let mode='sandbox',map='Overgrown Jungle',ready=false,xpClock=0;
let goreIntensity='high';
try{goreIntensity=localStorage.getItem('lucidPrimalGore')||'high'}catch{}
const GORE_CONFIG={low:{particles:6,life:4.5,mark:false,maxMarks:0},medium:{particles:13,life:7.5,mark:true,maxMarks:28},high:{particles:22,life:11,mark:true,maxMarks:58}};
let goreConfig=GORE_CONFIG[goreIntensity]||GORE_CONFIG.high;

const MONSTERS=[["Ling Ling","Banana Blitz","Stun nearby players with a banana burst.",0,10250824],["Shadow Kong","Shadow Dash","Burst forward in a short shadow dash.",10,2698040],["Mossback","Root Trap","Place a temporary root snare.",20,5466946],["Ember","Fire Trail","Leave a brief fiery trail behind you.",30,12144174],["Frostbite","Ice Blast","Release a slowing frost pulse.",40,8178137],["Crystal","Crystal Shield","Raise a short-lived crystal guard.",50,9140681],["Boulder","Ground Slam","Send out a short-range ground shockwave.",60,8484709],["Toxic","Poison Cloud","Create a brief poisonous-looking mist.",70,6986821],["Goldrush","Treasure Sense","Reveal nearby collectible points.",80,12884789],["Hellhound","Infernal Roar","Roar to briefly disrupt nearby players.",90,9318443],["Glitch","Teleport Error","Blink a short distance forward.",100,6060217],["Phantom","Phase Walk","Become briefly translucent.",110,10329017],["Brutus","Power Leap","Perform a stronger forward leap.",120,8409403],["Voltage","Chain Lightning","Send a short-range electric pulse.",130,10394674],["Abyss","Deep Dive","Briefly reduce visibility around you.",140,3165554],["King Kongor","Royal Command","Emit a powerful team-radius roar.",150,10254903],["Nightmare","False Sight","Create a brief decoy silhouette.",160,5780047],["Titan","Unstoppable","Gain a short burst of knockback resistance.",170,7829367],["Voidwalker","Rift Portal","Place a short-lived return marker.",180,4799368],["The Forgotten","Total Darkness","Create a brief darkness pulse.",190,2236455]];
function saveProfile(){try{localStorage.setItem(profileKey,JSON.stringify(profile))}catch{}}
function monsterUnlocked(index){return index===0||profile.level>=MONSTERS[index][3]||(profile.ownedMonsters||[]).includes(index)}
function renderRoster(){
 const grid=$('rosterGrid');if(!grid)return;grid.innerHTML='';
 $('levelLabel').textContent='LEVEL '+profile.level;
 const into=profile.xp%100;$('xpLabel').textContent=into+' / 100 XP to next level';
 $('progressFill').style.width=into+'%';
 $('selectedLabel').textContent='Selected: '+MONSTERS[profile.selectedMonster||0][0]+' — '+MONSTERS[profile.selectedMonster||0][2];
 MONSTERS.forEach((m,i)=>{
  const unlocked=monsterUnlocked(i),b=document.createElement('button');
  b.className='monster'+(profile.selectedMonster===i?' selected':'')+(!unlocked?' locked':'');
  b.disabled=!unlocked;b.innerHTML='<b>'+m[0]+'</b><small>'+m[1]+'</small><small>'+m[2]+'</small><small class="unlock">'+(unlocked?(profile.selectedMonster===i?'SELECTED':'UNLOCKED'):'UNLOCKS AT LEVEL '+m[3])+'</small>';
  b.addEventListener('click',()=>{if(!monsterUnlocked(i))return;profile.selectedMonster=i;saveProfile();renderRoster();});
  grid.appendChild(b);
 });
}
function awardPlayXP(dt){
 xpClock+=dt;if(xpClock<60)return;
 const earned=Math.floor(xpClock/60);xpClock-=earned*60;
 profile.xp+=earned*10;
 const nextLevel=Math.min(1000,Math.floor(profile.xp/100)+1);
 if(nextLevel>profile.level){profile.level=nextLevel;status('LEVEL UP! You reached level '+profile.level+'!');}
 saveProfile();renderRoster();
}

renderRoster();
const goreSelect=$('goreIntensity');
if(goreSelect){goreSelect.value=goreIntensity;goreSelect.addEventListener('change',()=>{goreIntensity=goreSelect.value;goreConfig=GORE_CONFIG[goreIntensity]||GORE_CONFIG.high;try{localStorage.setItem('lucidPrimalGore',goreIntensity)}catch{}})}
const colliders=[],movementSurfaces=[],remotePlayers=new Map(),hands=[],boardTargets=[],computerTargets=[],triggerWasDown=[false,false],handLast=[new THREE.Vector3(),new THREE.Vector3()];
const HAND_CONTACT_RADIUS=1.08,contactBox=new THREE.Box3(),contactPoint=new THREE.Vector3(),contactDelta=new THREE.Vector3();
const handLocalScratch=[new THREE.Vector3(),new THREE.Vector3()];
let computerPage='play',computerScreen=null,lobbyGroup=null;
let computerRig=null,computerMouse=null,computerMousePad=null,computerCursor=null,mouseHeldBy=-1;
const mouseGripWasDown=[false,false];
let computerTypingBuffer='';
let computerStatusMessage='';
let hatchAssembly=null,hatchPanelPivot=null,hatchLabel=null,hatchOpen=false,industrialDoors=[];
const HATCH={x:0,z:-5.72,halfWidth:1.18,halfDepth:1.08};
const UNDERGROUND_FLOOR=-6.15;
const PORTAL_DESTINATIONS=[{title:'THE SHOP',page:'shop',x:-9,z:-12,color:0xc8ff75},{title:'CAVE SUPPLIES',page:'caves',x:9,z:-12,color:0x83baff},{title:'PLAY',page:'play',x:0,z:-16,color:0xd9a6ff}];
let mansionLights=[],mansionAmbientLight=null,mansionMoonLight=null;
let tutorialActive=false,tutorialStep=0,tutorialTime=0,tutorialStageTime=0,tutorialStartPosition=new THREE.Vector3();
let tutorialHud=null,tutorialHudTimer=0,tutorialSawWallPush=false;
let mansionSequenceActive=false,mansionSequenceTime=0,lobbyReady=false;
const adminState={keys:['','',''],keyIndex:0,unlocked:false,pending:false,message:''};
const handCombatLast=[new THREE.Vector3(),new THREE.Vector3()],gripWasDown=[false,false],grabStarts=[null,null],lastPunchAt=[0,0];
let combatHandInitialized=false;
let velocity=new THREE.Vector3(),grounded=true,handInitialized=false,moveAccumulator=0;
const MAX_GROUND_SPEED=9.6,MAX_AIR_SPEED=8.8,HAND_PUSH_GAIN=10.4;
const clock=new THREE.Clock();
const tempMatrix=new THREE.Matrix4(),raycaster=new THREE.Raycaster();
const MODES=[['Sandbox','sandbox'],['Hide & Seek','hide_seek'],['Hunt','hunt'],['Bounty','bounty'],['Lights Out','lights_out'],['UFC','ufc'],['WWE','wwe'],['Cave','cave']];
const MAPS=['Overgrown Jungle','Crystal Caverns','The Facility','Frostbite Ridge','Abandoned Park'];
const COSMETICS=[
 {id:'leaf_crown',name:'Leaf Crown',currency:'lucidCoins',price:120},
 {id:'bone_necklace',name:'Bone Necklace',currency:'lucidCoins',price:180},
 {id:'crystal_pack',name:'Crystal Backpack',currency:'hollowCoins',price:160},
 {id:'ember_mask',name:'Ember Mask',currency:'lucidCoins',price:220},
 {id:'ghost_aura',name:'Ghost Aura',currency:'hollowCoins',price:140},
 {id:'royal_crown',name:'Royal Crown',currency:'lucidDiamonds',price:2}
];
const CAVE_SUPPLIES=[
 {id:'glowsticks',name:'Glowsticks',currency:'hollowCoins',price:25},
 {id:'flare',name:'Signal Flare',currency:'hollowCoins',price:40},
 {id:'rope',name:'Climbing Rope',currency:'lucidCoins',price:75},
 {id:'pickaxe',name:'Mining Pickaxe',currency:'lucidCoins',price:120},
 {id:'lantern',name:'Cave Lantern',currency:'hollowCoins',price:80}
];
function makeTextTexture(lines,width=1024,height=512){
 const c=document.createElement('canvas');c.width=width;c.height=height;const x=c.getContext('2d');
 x.fillStyle='#101a13';x.fillRect(0,0,width,height);x.strokeStyle='#c8ff75';x.lineWidth=12;x.strokeRect(8,8,width-16,height-16);
 x.textAlign='center';x.fillStyle='#c8ff75';x.font='900 62px system-ui';x.fillText(lines[0],width/2,90);
 x.fillStyle='#eef4e8';x.font='700 36px system-ui';
 lines.slice(1).forEach((line,i)=>x.fillText(line,width/2,165+i*56));
 const tex=new THREE.CanvasTexture(c);tex.colorSpace=THREE.SRGBColorSpace;return tex;
}
function addBox(x,y,z,sx,sy,sz,color,solid=true){
 const m=new THREE.Mesh(new THREE.BoxGeometry(sx,sy,sz),new THREE.MeshStandardMaterial({color,roughness:.92}));
 m.position.set(x,y,z);m.castShadow=true;m.receiveShadow=true;scene.add(m);
 if(solid){m.updateMatrixWorld();colliders.push(m)}return m;
}
function addTree(x,z,scale=1){
 const trunk=new THREE.Mesh(new THREE.CylinderGeometry(.18*scale,.28*scale,2.4*scale,7),new THREE.MeshStandardMaterial({color:0x59402a}));
 trunk.position.set(x,1.2*scale,z);trunk.castShadow=true;scene.add(trunk);
 const crown=new THREE.Mesh(new THREE.IcosahedronGeometry(1.25*scale,1),new THREE.MeshStandardMaterial({color:0x315b36,roughness:1}));
 crown.position.set(x,2.8*scale,z);crown.castShadow=true;scene.add(crown);
 // Trunk and canopy are solid simplified collision volumes.
 colliders.push(trunk,crown);
}
function makeBloodTexture(){
 const canvas=document.createElement('canvas');canvas.width=256;canvas.height=256;
 const ctx=canvas.getContext('2d');ctx.clearRect(0,0,256,256);
 const gradient=ctx.createRadialGradient(128,128,8,128,128,110);
 gradient.addColorStop(0,'rgba(75,3,7,.95)');gradient.addColorStop(.42,'rgba(105,5,12,.82)');gradient.addColorStop(.78,'rgba(55,2,8,.35)');gradient.addColorStop(1,'rgba(30,0,0,0)');
 ctx.fillStyle=gradient;ctx.beginPath();ctx.arc(128,128,110,0,Math.PI*2);ctx.fill();
 for(let i=0;i<34;i++){
  const a=Math.random()*Math.PI*2,r=25+Math.random()*88,x=128+Math.cos(a)*r,y=128+Math.sin(a)*r;
  ctx.fillStyle='rgba(75,2,8,'+(0.35+Math.random()*.5)+')';ctx.beginPath();ctx.ellipse(x,y,2+Math.random()*7,3+Math.random()*11,a,0,Math.PI*2);ctx.fill();
 }
 const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;return texture;
}
function addHorrorDecals(){
 const texture=makeBloodTexture();
 const material=new THREE.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2});
 const stains=[[-5,.012,-3,2.4,1.8,0],[5,.013,5,2.8,2.1,1],[-13,.014,11,2,1.5,2],[13,.014,-12,2.5,1.8,0],[0,.014,-20,3.2,1.6,1]];
 stains.forEach(([x,y,z,sx,sy,rot])=>{
  const mesh=new THREE.Mesh(new THREE.PlaneGeometry(sx,sy),material.clone());
  mesh.rotation.x=-Math.PI/2;mesh.rotation.z=rot;mesh.position.set(x,y,z);scene.add(mesh);
 });
 // A few old smears on solid walls sell the abandoned-horror setting.
 [[-8,1.2,-21.48,1.3,.7],[9,2.1,-21.48,.9,1.1],[21.48,1.1,4,.8,1.2]].forEach(([x,y,z,w,h])=>{
  const mesh=new THREE.Mesh(new THREE.PlaneGeometry(w,h),material.clone());
  mesh.position.set(x,y,z);if(z!==-21.48)mesh.rotation.y=-Math.PI/2;scene.add(mesh);
 });
 const red=new THREE.PointLight(0x8c0711,3,11);red.position.set(-15,3,-14);scene.add(red);
 const red2=new THREE.PointLight(0x7d0710,2.4,9);red2.position.set(15,2,14);scene.add(red2);
}
function addForestTree(x,z,scale=1){
 const trunkMat=new THREE.MeshStandardMaterial({color:0x231e19,roughness:1});
 const leafMat=new THREE.MeshStandardMaterial({color:0x101d18,roughness:1});
 const trunk=new THREE.Mesh(new THREE.CylinderGeometry(.28*scale,.52*scale,7.5*scale,8),trunkMat);
 trunk.position.set(x,3.75*scale,z);trunk.rotation.z=(x<0?-.08:.08);trunk.castShadow=true;scene.add(trunk);colliders.push(trunk);
 const crown=new THREE.Mesh(new THREE.IcosahedronGeometry(2.15*scale,1),leafMat);
 crown.position.set(x,7.4*scale,z);crown.scale.set(1.25,1.0,1.0);crown.castShadow=false;scene.add(crown);
 for(let branch=0;branch<3;branch++){
  const b=new THREE.Mesh(new THREE.CylinderGeometry(.07*scale,.15*scale,2.6*scale,6),trunkMat);
  b.position.set(x+(branch-1)*.8*scale,4.1*scale,z-.2*scale);b.rotation.z=(branch-1)*.62;b.rotation.x=.25;scene.add(b);
 }
}
function addForestLantern(x,z){
 const pole=new THREE.Mesh(new THREE.CylinderGeometry(.055,.08,2.05,7),new THREE.MeshStandardMaterial({color:0x33281c,roughness:.9}));
 pole.position.set(x,1.02,z);pole.castShadow=true;scene.add(pole);
 const cage=new THREE.Mesh(new THREE.BoxGeometry(.23,.36,.23),new THREE.MeshStandardMaterial({color:0x3e3021,metalness:.35,roughness:.5}));
 cage.position.set(x,2.16,z);scene.add(cage);
 const glow=new THREE.Mesh(new THREE.SphereGeometry(.11,9,7),new THREE.MeshBasicMaterial({color:0xffbd62}));
 glow.position.set(x,2.16,z);scene.add(glow);
 const light=new THREE.PointLight(0xffa64f,1.1,7,2);light.position.set(x,2.25,z);scene.add(light);
 mansionLights.push(light);
}
function mansionBlock(x,y,z,w,h,d,color,collide=true,roughness=.95){
 const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),new THREE.MeshStandardMaterial({color,roughness}));
 mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;scene.add(mesh);
 if(collide)colliders.push(mesh);
 return mesh;
}
function makeMansionEnvironment(){
 const stone=0x34383a,stoneDark=0x22292a,wood=0x302318,woodLight=0x4b3321;
 // Wide stone foundation, walkable courtyard and a tall, timber-framed mansion shell.
 const hx=HATCH.halfWidth+.14,hz0=HATCH.z-HATCH.halfDepth-.14,hz1=HATCH.z+HATCH.halfDepth+.14;
 mansionBlock(0,-.13,(-18.5+hz0)/2,29,.28,hz0+18.5,stoneDark,false);
 mansionBlock(0,-.13,(hz1+4.5)/2,29,.28,4.5-hz1,stoneDark,false);
 mansionBlock((-14.5-hx)/2,-.13,(hz0+hz1)/2,14.5-hx,.28,hz1-hz0,stoneDark,false);
 mansionBlock((hx+14.5)/2,-.13,(hz0+hz1)/2,14.5-hx,.28,hz1-hz0,stoneDark,false);
 mansionBlock(-14,2.35,-7,.9,4.7,22,stone,true);
 mansionBlock(14,2.35,-7,.9,4.7,22,stone,true);
 mansionBlock(0,2.35,-18,28.8,4.7,.9,stone,true);
 mansionBlock(-9,2.35,3.1,10,4.7,.9,stone,true);
 mansionBlock(9,2.35,3.1,10,4.7,.9,stone,true);
 mansionBlock(0,4.75,3.1,8.2,.65,1.1,stoneDark,true);
 // Heavy roof and exposed timber supports create a recognisable stone-and-wood silhouette.
 mansionBlock(0,5.25,-7,29,1.0,23,0x211d1a,false);
 for(const x of [-12.8,-9,-5,0,5,9,12.8]){
  mansionBlock(x,2.4,-7,.23,4.5,.28,woodLight,true);
  mansionBlock(x,4.65,-7,.28,.22,20,woodLight,false);
 }
 for(const z of [-3,-8,-13]){
  mansionBlock(-13.45,2.3,z,.25,4.3,.28,wood,true);
  mansionBlock(13.45,2.3,z,.25,4.3,.28,wood,true);
 }
 // Two monumental, already-open wooden doors at the mansion entrance.
 const leftDoor=new THREE.Group();leftDoor.position.set(-4,0,2.78);
 const leftLeaf=new THREE.Mesh(new THREE.BoxGeometry(3.9,4.0,.32),new THREE.MeshStandardMaterial({color:wood,roughness:1}));
 leftLeaf.position.set(1.85,2,0);leftDoor.add(leftLeaf);leftDoor.rotation.y=-.72;scene.add(leftDoor);
 const rightDoor=new THREE.Group();rightDoor.position.set(4,0,2.78);
 const rightLeaf=new THREE.Mesh(new THREE.BoxGeometry(3.9,4.0,.32),new THREE.MeshStandardMaterial({color:wood,roughness:1}));
 rightLeaf.position.set(-1.85,2,0);rightDoor.add(rightLeaf);rightDoor.rotation.y=.72;scene.add(rightDoor);
 // Arched-looking stone pillars and dim windows.
 for(const x of [-12,12]){
  for(const z of [-2,-8,-14]){
   const pillar=new THREE.Mesh(new THREE.CylinderGeometry(.42,.52,4.7,8),new THREE.MeshStandardMaterial({color:stone,roughness:1}));
   pillar.position.set(x,2.35,z);pillar.castShadow=true;scene.add(pillar);colliders.push(pillar);
  }
  for(const z of [-5,-11,-16]){
   const window=new THREE.Mesh(new THREE.PlaneGeometry(1.7,2.0),new THREE.MeshBasicMaterial({color:0x8e7041,transparent:true,opacity:.22,side:THREE.DoubleSide}));
   window.position.set(x<0?-13.51:13.51,2.5,z);window.rotation.y=x<0?Math.PI/2:-Math.PI/2;scene.add(window);
  }
 }
 // Forest approach: narrow stone path, tall silhouettes and glowing lanterns.
 for(let i=0;i<8;i++){
  const z=14-i*1.6;
  const slab=mansionBlock(Math.sin(i*.7)*.28,.035,z,2.9,.12,1.05,0x353b36,false);
  slab.rotation.y=(i%2?.08:-.06);
 }
 const treeSpots=[
  [-9,15,1.15],[9,15,1.2],[-12,11,1.35],[12,10,1.25],
  [-8,7,1.0],[8,7,1.1],[-13,3,1.2],[13,3,1.25],
  [-17,-1,1.4],[17,-2,1.35],[-17,-10,1.3],[17,-11,1.25],
  [-17,-18,1.05],[17,-18,1.1],[-7,19,.8],[7,19,.8]
 ];
 treeSpots.forEach(([x,z,s])=>addForestTree(x,z,s));
 for(const z of [14,10,6,2]){addForestLantern(-2.5,z);addForestLantern(2.5,z)}
 // Clusters of glowing mushrooms guide the path without turning it into a bright theme park.
 for(const [x,z] of [[-5,12],[5,9],[-6,5],[6,2],[-10,1],[10,1]]){
  const stem=new THREE.Mesh(new THREE.CylinderGeometry(.07,.1,.36,7),new THREE.MeshStandardMaterial({color:0xaaa18a,roughness:1}));
  stem.position.set(x,.18,z);scene.add(stem);
  const cap=new THREE.Mesh(new THREE.SphereGeometry(.24,10,8),new THREE.MeshStandardMaterial({color:0x4b7150,emissive:0x102815,roughness:.7}));
  cap.position.set(x,.42,z);cap.scale.y=.48;scene.add(cap);
  const glow=new THREE.PointLight(0x74a96b,.36,3);glow.position.set(x,.58,z);scene.add(glow);
 }
 // Mansion lamps are the lights used by the scripted flicker/off/on entrance.
 mansionLights=[];
 for(const [x,z] of [[-8,-4],[8,-4],[-8,-10],[8,-10],[0,-15],[0,-3]]){
  const fixture=new THREE.Mesh(new THREE.BoxGeometry(.65,.18,.65),new THREE.MeshStandardMaterial({color:0x171816,roughness:1}));
  fixture.position.set(x,4.5,z);scene.add(fixture);
  const lamp=new THREE.PointLight(0xffbc75,2.1,12,2);lamp.position.set(x,4.05,z);scene.add(lamp);
  lamp.userData.baseIntensity=2.1;mansionLights.push(lamp);
 }
 for(const x of [-5,5]){
  const torch=new THREE.PointLight(0xff8c43,1.15,8,2);torch.position.set(x,2.1,0);scene.add(torch);
  torch.userData.baseIntensity=1.15;mansionLights.push(torch);
 }
}
function setTutorialMessage(lines){
 if(!camera)return;
 if(!tutorialHud){
  tutorialHud=new THREE.Mesh(new THREE.PlaneGeometry(1.72,.92),new THREE.MeshBasicMaterial({transparent:true,depthWrite:false,side:THREE.DoubleSide}));
  tutorialHud.position.set(0,-.58,-2.45);camera.add(tutorialHud);
 }
 const old=tutorialHud.material.map;
 tutorialHud.material.map=makeTextTexture(lines,768,512);tutorialHud.material.needsUpdate=true;old?.dispose();tutorialHud.visible=true;
}
function setTutorialStep(step){
 tutorialStep=step;tutorialStageTime=0;
 const messages=[
  ['PRIMAL TRAINING','MOVE','Swing your arms and push','against the floor to move.'],
  ['PRIMAL TRAINING','JUMP','Plant both hands on the ground','and push down to launch upward.'],
  ['PRIMAL TRAINING','CLIMB','Place a hand on a wall or tree,','then pull away to push yourself.'],
  ['FOLLOW THE LANTERNS','THE MANSION','Walk along the forest path','and enter the stone mansion.']
 ];
 setTutorialMessage(messages[Math.max(0,Math.min(3,step))]);
}
function beginMansionEntry(){
 if(mansionSequenceActive||lobbyReady)return;
 mansionSequenceActive=true;mansionSequenceTime=0;
 if(tutorialHud)setTutorialMessage(['THE OLD MANSION','The lights begin to flicker...','Keep walking.']);
}
function updateMansionSequence(dt){
 if(!mansionSequenceActive)return;
 mansionSequenceTime+=dt;
 const t=mansionSequenceTime;
 if(t<1.55){
  const flicker=(Math.floor(t*18)%4===0)?.08:(Math.random()>.13?1:.18);
  mansionAmbientLight.intensity=.7*flicker;
  mansionMoonLight.intensity=.62*flicker;
  mansionLights.forEach(light=>light.intensity=light.userData.baseIntensity*flicker);
 }else if(t<2.25){
  mansionAmbientLight.intensity=.025;mansionMoonLight.intensity=.015;
  mansionLights.forEach(light=>light.intensity=0);
 }else if(t<3.25){
  const blend=THREE.MathUtils.clamp((t-2.25)/.8,0,1);
  mansionAmbientLight.intensity=THREE.MathUtils.lerp(.025,.7,blend);
  mansionMoonLight.intensity=THREE.MathUtils.lerp(.015,.62,blend);
  mansionLights.forEach(light=>light.intensity=light.userData.baseIntensity*blend);
 }else{
  mansionAmbientLight.intensity=.7;mansionMoonLight.intensity=.62;
  mansionLights.forEach(light=>light.intensity=light.userData.baseIntensity);
  mansionSequenceActive=false;lobbyReady=true;tutorialActive=false;
  if(lobbyGroup)lobbyGroup.visible=true;
  try{localStorage.setItem('lucidPrimalTutorialComplete','1')}catch{}
  updateComputerScreen();
  setTutorialMessage(['WELCOME TO THE MANSION HUB','PLAY · SHOP · CAVES · ADMIN','Point at a computer button','and press the trigger to select.']);
  tutorialHudTimer=9;
 }
}
function updateTutorial(dt){
 if(tutorialActive){
  tutorialTime+=dt;tutorialStageTime+=dt;
  const planar=Math.hypot(rig.position.x-tutorialStartPosition.x,rig.position.z-tutorialStartPosition.z);
  if(tutorialStep===0&&planar>1.3)setTutorialStep(1);
  else if(tutorialStep===1&&(rig.position.y>.38||tutorialStageTime>28))setTutorialStep(2);
  else if(tutorialStep===2&&(tutorialSawWallPush||tutorialStageTime>24))setTutorialStep(3);
  if(rig.position.z<1.4&&Math.abs(rig.position.x)<5.2){if(tutorialStep<3)setTutorialStep(3);beginMansionEntry()}
 }
 updateMansionSequence(dt);
 if(tutorialHudTimer>0){tutorialHudTimer-=dt;if(tutorialHudTimer<=0&&tutorialHud)tutorialHud.visible=false}
}

function industrialBox(parent,x,y,z,w,h,d,color,metalness=0,roughness=.86,solid=false){
 const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),new THREE.MeshStandardMaterial({color,metalness,roughness}));
 mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;
 (parent||scene).add(mesh);
 if(solid)colliders.push(mesh);
 return mesh;
}
function updateHatchSign(){
 if(!hatchLabel)return;
 const old=hatchLabel.material.map;
 hatchLabel.material.map=makeTextTexture([hatchOpen?'HATCH OPEN':'OPEN HATCH',hatchOpen?'DESCEND BELOW':'PRESS TRIGGER'],384,180);
 hatchLabel.material.needsUpdate=true;old?.dispose();
}
function makeHatchEntrance(){
 hatchAssembly=new THREE.Group();hatchAssembly.position.set(HATCH.x,0,HATCH.z);scene.add(hatchAssembly);
 const frameMat=new THREE.MeshStandardMaterial({color:0x343b3c,metalness:.72,roughness:.48});
 const lidMat=new THREE.MeshStandardMaterial({color:0x202829,metalness:.68,roughness:.55});
 // A small steel service hatch sits in the original mansion floor, with a real openable lid.
 const frameParts=[
  [0,.025,-1.13,2.55,.14,.16], [0,.025,1.13,2.55,.14,.16],
  [-1.2,.025,0,.16,.14,2.25], [1.2,.025,0,.16,.14,2.25]
 ];
 frameParts.forEach(([x,y,z,w,h,d])=>{const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),frameMat);m.position.set(x,y,z);hatchAssembly.add(m)});
 hatchPanelPivot=new THREE.Group();hatchPanelPivot.position.set(-1.12,.09,-1.02);hatchAssembly.add(hatchPanelPivot);
 const lid=new THREE.Mesh(new THREE.BoxGeometry(2.22,.13,2.02),lidMat);lid.position.set(1.11,0,1.01);lid.castShadow=true;hatchPanelPivot.add(lid);
 for(const x of [.35,1.87]){
  const handle=new THREE.Mesh(new THREE.BoxGeometry(.22,.07,.07),frameMat);handle.position.set(x,.105,1.65);lid.add(handle);
 }
 for(let i=0;i<6;i++){
  const bolt=new THREE.Mesh(new THREE.CylinderGeometry(.035,.035,.025,8),new THREE.MeshStandardMaterial({color:0x9ca5a2,metalness:.9,roughness:.3}));
  bolt.rotation.x=Math.PI/2;bolt.position.set(-.94+(i%3)*.94,.11,-.83+Math.floor(i/3)*1.66);hatchAssembly.add(bolt);
 }
 // Vertical shaft walls, plus ladder rails and rungs, lead down to the lower floor.
 const shaftY=UNDERGROUND_FLOOR/2;
 industrialBox(null,HATCH.x-1.19,shaftY,HATCH.z,.13,6.12,2.18,0x353c3e,.18,.9,true);
 industrialBox(null,HATCH.x+1.19,shaftY,HATCH.z,.13,6.12,2.18,0x353c3e,.18,.9,true);
 industrialBox(null,HATCH.x,shaftY,HATCH.z-1.13,2.25,6.12,.13,0x353c3e,.18,.9,true);
 industrialBox(null,HATCH.x,shaftY,HATCH.z+1.13,2.25,6.12,.13,0x353c3e,.18,.9,true);
 const railMat=new THREE.MeshStandardMaterial({color:0x7d8988,metalness:.75,roughness:.38});
 for(const x of [-.78,.78]){
  const rail=new THREE.Mesh(new THREE.CylinderGeometry(.045,.045,5.75,8),railMat);
  rail.position.set(HATCH.x+x,-2.95,HATCH.z+.82);rail.castShadow=true;scene.add(rail);
 }
 for(let i=0;i<13;i++){
  const rung=new THREE.Mesh(new THREE.CylinderGeometry(.035,.035,1.52,8),railMat);
  rung.rotation.z=Math.PI/2;rung.position.set(HATCH.x,-.52-i*.43,HATCH.z+.82);scene.add(rung);
 }
 const reader=new THREE.Mesh(new THREE.BoxGeometry(.82,.92,.16),new THREE.MeshStandardMaterial({color:0x252d2d,metalness:.48,roughness:.55}));
 reader.position.set(HATCH.x+1.78,1.15,HATCH.z+.1);scene.add(reader);
 hatchLabel=new THREE.Mesh(new THREE.PlaneGeometry(.72,.58),new THREE.MeshBasicMaterial({map:makeTextTexture(['OPEN HATCH','PRESS TRIGGER'],384,180),side:THREE.DoubleSide}));
 hatchLabel.position.set(HATCH.x+1.78,1.18,HATCH.z+.012);scene.add(hatchLabel);
 hatchLabel.userData.action={type:'hatchToggle'};computerTargets.push(hatchLabel);
 updateHatchSign();
}
function toggleHatch(){
 if(!hatchPanelPivot)return;
 const inShaft=Math.abs(rig.position.x-HATCH.x)<HATCH.halfWidth&&Math.abs(rig.position.z-HATCH.z)<HATCH.halfDepth&&rig.position.y<-.25;
 if(hatchOpen&&inShaft){status('Move clear of the hatch before closing it.');return}
 hatchOpen=!hatchOpen;updateHatchSign();
 status(hatchOpen?'Hatch unlocked — climb down the ladder.':'Hatch closed.');
}
function makeIndustrialDoor(index,x,z,side,name){
 const wallX=x,worldFloor=UNDERGROUND_FLOOR,doorWidth=2.75,doorHeight=3.45;
 const frameMat=new THREE.MeshStandardMaterial({color:0x252c2d,metalness:.55,roughness:.65});
 industrialBox(null,wallX,worldFloor+doorHeight/2,z-doorWidth/2,.34,doorHeight,.18,0x6a7472,.35,.7,true);
 industrialBox(null,wallX,worldFloor+doorHeight/2,z+doorWidth/2,.34,doorHeight,.18,0x6a7472,.35,.7,true);
 industrialBox(null,wallX,worldFloor+doorHeight+.1,z,.38,.2,doorWidth+.2,0x202728,.45,.65,true);
 const pivot=new THREE.Group();pivot.position.set(wallX,worldFloor,z-doorWidth/2);scene.add(pivot);
 const panel=new THREE.Mesh(new THREE.BoxGeometry(.16,doorHeight-.12,doorWidth-.1),new THREE.MeshStandardMaterial({color:0x333d3e,metalness:.62,roughness:.5}));
 panel.position.set(0,(doorHeight-.12)/2,(doorWidth-.1)/2);panel.castShadow=true;pivot.add(panel);
 const stripe=new THREE.Mesh(new THREE.BoxGeometry(.18,.22,doorWidth-.18),new THREE.MeshStandardMaterial({color:0xd9ae35,metalness:.15,roughness:.7}));
 stripe.position.set(0,1.05,(doorWidth-.1)/2);pivot.add(stripe);
 const window=new THREE.Mesh(new THREE.BoxGeometry(.025,.75,.9),new THREE.MeshStandardMaterial({color:0x0d171a,metalness:.2,roughness:.35,emissive:0x071215}));
 window.position.set(side*.095,2.25,(doorWidth-.1)/2);pivot.add(window);
 const reader=new THREE.Mesh(new THREE.BoxGeometry(.18,.48,.55),new THREE.MeshStandardMaterial({color:0x1b2525,metalness:.5,roughness:.45}));
 reader.position.set(wallX-side*.38,worldFloor+1.35,z);scene.add(reader);
 const panelTarget=new THREE.Mesh(new THREE.PlaneGeometry(.46,.3),new THREE.MeshBasicMaterial({map:makeTextTexture(['OPEN','DOOR'],256,160),side:THREE.DoubleSide}));
 panelTarget.position.set(wallX-side*.29,worldFloor+1.35,z);panelTarget.rotation.y=side<0?Math.PI/2:-Math.PI/2;scene.add(panelTarget);
 panelTarget.userData.action={type:'doorToggle',index};computerTargets.push(panelTarget);
 industrialDoors.push({name,x:wallX,z,side,pivot,open:false,angle:0,target:panelTarget});
}
function toggleIndustrialDoor(index){
 const door=industrialDoors[index];if(!door)return;
 door.open=!door.open;
 const old=door.target.material.map;
 door.target.material.map=makeTextTexture([door.open?'CLOSE':'OPEN',door.name.toUpperCase()],256,160);
 door.target.material.needsUpdate=true;old?.dispose();
 status(door.name+' '+(door.open?'opened.':'closed.'));
}
function makeShopPreview(id){
 const g=new THREE.Group();
 const gold=new THREE.MeshStandardMaterial({color:0xd7b84d,metalness:.72,roughness:.32});
 const bone=new THREE.MeshStandardMaterial({color:0xd5cdb5,roughness:.9});
 const green=new THREE.MeshStandardMaterial({color:0x5b8c43,roughness:.76});
 const orange=new THREE.MeshStandardMaterial({color:0xc34b1b,metalness:.15,roughness:.55,emissive:0x351005});
 const blue=new THREE.MeshStandardMaterial({color:0x4d9bce,metalness:.35,roughness:.42});
 if(id==='leaf_crown'){
  const ring=new THREE.Mesh(new THREE.TorusGeometry(.34,.055,8,24),green);ring.rotation.x=Math.PI/2;g.add(ring);
  for(let i=0;i<7;i++){const leaf=new THREE.Mesh(new THREE.SphereGeometry(.11,8,6),green);const a=i/7*Math.PI*2;leaf.scale.set(.55,1.6,.5);leaf.position.set(Math.cos(a)*.32,.1,Math.sin(a)*.32);g.add(leaf)}
 }else if(id==='bone_necklace'){
  const ring=new THREE.Mesh(new THREE.TorusGeometry(.34,.045,8,24),bone);ring.rotation.x=Math.PI/2;g.add(ring);
  for(let i=0;i<9;i++){const bead=new THREE.Mesh(new THREE.SphereGeometry(.07,8,6),bone);const a=i/9*Math.PI*2;bead.position.set(Math.cos(a)*.34,-.03,Math.sin(a)*.34);g.add(bead)}
 }else if(id==='crystal_pack'){
  const pack=new THREE.Mesh(new THREE.BoxGeometry(.52,.62,.32),blue);pack.position.y=.12;g.add(pack);
  for(const x of [-.23,.23]){const strap=new THREE.Mesh(new THREE.BoxGeometry(.09,.65,.38),gold);strap.position.set(x,.12,.02);g.add(strap)}
  const crystal=new THREE.Mesh(new THREE.OctahedronGeometry(.2,0),new THREE.MeshStandardMaterial({color:0x9ee7ff,metalness:.35,roughness:.2,emissive:0x0c3140}));crystal.position.set(0,.52,-.08);g.add(crystal);
 }else if(id==='ember_mask'){
  const mask=new THREE.Mesh(new THREE.SphereGeometry(.42,16,12),orange);mask.scale.set(1.15,.82,.32);g.add(mask);
  const dark=new THREE.MeshStandardMaterial({color:0x151514,roughness:.95});
  for(const x of [-.17,.17]){const eye=new THREE.Mesh(new THREE.SphereGeometry(.075,8,6),dark);eye.position.set(x,.08,.28);g.add(eye)}
  const brow=new THREE.Mesh(new THREE.BoxGeometry(.62,.07,.08),gold);brow.position.set(0,.24,.25);g.add(brow);
 }else if(id==='ghost_aura'){
  const ring=new THREE.Mesh(new THREE.TorusGeometry(.62,.055,8,32),new THREE.MeshBasicMaterial({color:0x8bc4ff,transparent:true,opacity:.72}));g.add(ring);
  const inner=new THREE.Mesh(new THREE.TorusGeometry(.48,.025,8,32),new THREE.MeshBasicMaterial({color:0xd3f0ff,transparent:true,opacity:.55}));inner.rotation.y=.6;g.add(inner);
 }else if(id==='royal_crown'){
  const ring=new THREE.Mesh(new THREE.TorusGeometry(.34,.06,8,24),gold);ring.rotation.x=Math.PI/2;g.add(ring);
  for(let i=0;i<6;i++){const spike=new THREE.Mesh(new THREE.ConeGeometry(.075,.35,6),gold);const a=i/6*Math.PI*2;spike.position.set(Math.cos(a)*.31,.2,Math.sin(a)*.31);g.add(spike)}
 }
 return g;
}
function makeShopShowcases(){
 COSMETICS.forEach((item,i)=>{
  const x=-14.2,z=-17.0+i*4.05;
  const base=industrialBox(lobbyGroup,x,.28,z,1.35,.48,1.35,0x343d3d,.42,.55,false);
  const trim=industrialBox(lobbyGroup,x,.54,z,1.42,.07,1.42,0x727d7b,.55,.42,false);
  const preview=makeShopPreview(item.id);preview.position.set(x,1.05,z);preview.scale.setScalar(.82);lobbyGroup.add(preview);
  const currency=item.currency==='lucidCoins'?'LC':item.currency==='hollowCoins'?'HC':'LD';
  const plaque=new THREE.Mesh(new THREE.PlaneGeometry(1.45,.42),new THREE.MeshBasicMaterial({map:makeTextTexture([item.name.toUpperCase(),item.price+' '+currency],384,180),side:THREE.DoubleSide}));
  plaque.position.set(x,.78,z+.76);lobbyGroup.add(plaque);
  const buy=new THREE.Mesh(new THREE.PlaneGeometry(1.24,.3),new THREE.MeshBasicMaterial({map:makeTextTexture(['BUY / EQUIP'],320,140),side:THREE.DoubleSide}));
  buy.position.set(x,.43,z+.76);buy.userData.action={type:'cosmetic',id:item.id};lobbyGroup.add(buy);computerTargets.push(buy);
 });
}
function makeVotingBoard(title,x,y,z,rotationY,entries){
 const board=new THREE.Group();board.position.set(x,y,z);board.rotation.y=rotationY;lobbyGroup.add(board);
 const frame= new THREE.Mesh(new THREE.BoxGeometry(6.1,2.7,.22),new THREE.MeshStandardMaterial({color:0x101617,metalness:.55,roughness:.52}));
 board.add(frame);
 const screen=new THREE.Mesh(new THREE.PlaneGeometry(5.78,2.43),new THREE.MeshBasicMaterial({map:makeTextTexture([title,'POINT AT A TILE AND PRESS TRIGGER','SET YOUR PICK, THEN SUBMIT VOTE'],768,320),side:THREE.DoubleSide}));
 screen.position.z=.122;board.add(screen);
 entries.forEach((entry,i)=>{
  const col=i%4,row=Math.floor(i/4),bx=-2.16+col*1.44,by=.47-row*.82;
  const button=new THREE.Mesh(new THREE.PlaneGeometry(1.3,.66),new THREE.MeshBasicMaterial({map:makeTextTexture([entry.label],320,160),side:THREE.DoubleSide}));
  button.position.set(bx,by,.132);button.userData.action=entry.action;board.add(button);computerTargets.push(button);
 });
}
function makeUndergroundIndustrialLobby(){
 lobbyGroup.position.y=UNDERGROUND_FLOOR;

 const floorY=UNDERGROUND_FLOOR+.015;
 const wallY=UNDERGROUND_FLOOR+2.86;
 const wallH=5.72;
 const ceilingY=UNDERGROUND_FLOOR+5.72;
 const concrete=0x42494a, darkConcrete=0x252d2f, steel=0x303a3c;
 const hazard=0xd6ac32;
 const glassMat=new THREE.MeshStandardMaterial({color:0x9bd5d8,metalness:.28,roughness:.16,transparent:true,opacity:.28,side:THREE.DoubleSide});
 const darkGlass=new THREE.MeshStandardMaterial({color:0x14292c,metalness:.3,roughness:.18,transparent:true,opacity:.68,side:THREE.DoubleSide});
 const glowCyan=new THREE.MeshStandardMaterial({color:0x69d8df,emissive:0x1e8490,emissiveIntensity:1.25,metalness:.25,roughness:.28});
 const glowRed=new THREE.MeshStandardMaterial({color:0xd54d3d,emissive:0x9c1c12,emissiveIntensity:1.0,roughness:.4});
 const trimMat=new THREE.MeshStandardMaterial({color:0x77817e,metalness:.72,roughness:.42});
 const labelMat=(lines,w=2.8,h=.8)=>new THREE.MeshBasicMaterial({map:makeTextTexture(lines,512,180),side:THREE.DoubleSide});

 // The new underground complex is a connected, multi-wing facility rather than
 // one small bunker room. All floors are real locomotion surfaces.
 const makeFloor=(x,z,w,d,color=0x353c3d)=>{
  const mesh=new THREE.Mesh(new THREE.PlaneGeometry(w,d),new THREE.MeshStandardMaterial({color,roughness:.94,metalness:.08}));
  mesh.rotation.x=-Math.PI/2;mesh.position.set(x,floorY,z);mesh.receiveShadow=true;scene.add(mesh);
  mesh.userData.movementSurface=true;colliders.push(mesh);
  return mesh;
 };
 const wall=(x,z,w,h,d,color=concrete,metal=.08,rough=.92,solid=true)=>{
  return industrialBox(null,x,wallY,z,w,h,d,color,metal,rough,solid);
 };
 const ceiling=(x,z,w,d)=>{
  industrialBox(null,x,ceilingY,z,w,.28,d,0x293133,.28,.78,false);
 };
 const strip=(x,z,w,d,color=hazard)=>{
  const mesh=industrialBox(null,x,floorY+.035,z,w,.055,d,color,.12,.62,false);
  return mesh;
 };
 const sign=(title,subtitle,x,y,z,rotationY=0,width=3.8)=>{
  const backing=new THREE.Mesh(new THREE.BoxGeometry(width,.94,.13),new THREE.MeshStandardMaterial({color:0x11191b,metalness:.5,roughness:.58}));
  backing.position.set(x,y,z);backing.rotation.y=rotationY;scene.add(backing);
  const face=new THREE.Mesh(new THREE.PlaneGeometry(width-.18,.76),labelMat([title,subtitle],width,.76));
  face.position.set(x,y,z+(rotationY===Math.PI?-.075:.075));face.rotation.y=rotationY;scene.add(face);
  return face;
 };
 const lamp=(x,z,color=0xd7e6e5,intensity=1.25,range=18)=>{
  const panel=industrialBox(null,x,ceilingY-.17,z,2.7,.08,.75,0xe3eeee,.08,.26,false);
  panel.material.emissive=new THREE.Color(color);panel.material.emissiveIntensity=.9;
  const light=new THREE.PointLight(color,intensity,range,2);light.position.set(x,ceilingY-.55,z);scene.add(light);
  return light;
 };
 const pipe=(x,y,z,length,axis='z',radius=.12,color=0x5d6969)=>{
  const mesh=new THREE.Mesh(new THREE.CylinderGeometry(radius,radius,length,10),new THREE.MeshStandardMaterial({color,metalness:.72,roughness:.42}));
  if(axis==='x')mesh.rotation.z=Math.PI/2;
  if(axis==='z')mesh.rotation.x=Math.PI/2;
  mesh.position.set(x,y,z);mesh.castShadow=true;scene.add(mesh);
  return mesh;
 };
 const screen=(x,y,z,rotationY=0,lines=['FACILITY MONITOR','SYSTEM ONLINE'])=>{
  const frame=new THREE.Mesh(new THREE.BoxGeometry(1.7,1.12,.12),new THREE.MeshStandardMaterial({color:0x101718,metalness:.55,roughness:.35}));
  frame.position.set(x,y,z);frame.rotation.y=rotationY;scene.add(frame);
  const face=new THREE.Mesh(new THREE.PlaneGeometry(1.52,.94),new THREE.MeshBasicMaterial({map:makeTextTexture(lines,384,220),side:THREE.DoubleSide}));
  face.position.set(x,y,z+(rotationY===Math.PI?-.07:.07));face.rotation.y=rotationY;scene.add(face);
  return frame;
 };
 const gate=(index,x,z,width,name,side=1)=>{
  const height=3.65, hinge=new THREE.Group();
  hinge.position.set(x-width/2,floorY,z);scene.add(hinge);
  const panel=new THREE.Mesh(new THREE.BoxGeometry(width-.12,height,.2),new THREE.MeshStandardMaterial({color:0x323d3e,metalness:.68,roughness:.48}));
  panel.position.set((width-.12)/2,height/2,0);panel.castShadow=true;hinge.add(panel);colliders.push(panel);
  const yellow=new THREE.Mesh(new THREE.BoxGeometry(width-.25,.2,.23),new THREE.MeshStandardMaterial({color:hazard,metalness:.18,roughness:.68}));
  yellow.position.set((width-.12)/2,1.15,0);hinge.add(yellow);
  const glass=new THREE.Mesh(new THREE.BoxGeometry(width*.42,.62,.035),darkGlass);
  glass.position.set((width-.12)/2,2.55,.115);hinge.add(glass);
  const target=new THREE.Mesh(new THREE.PlaneGeometry(.82,.48),new THREE.MeshBasicMaterial({map:makeTextTexture(['OPEN',name.toUpperCase()],256,160),side:THREE.DoubleSide}));
  target.position.set(x+width/2+.72,floorY+1.38,z+.2);
  target.userData.action={type:'doorToggle',index};scene.add(target);computerTargets.push(target);
  industrialDoors.push({name,x,z,side,pivot:hinge,open:false,angle:0,target});
 };
 const tank=(x,z,scale=1,color=0x65dbe5)=>{
  const base=industrialBox(null,x,floorY+.22,z,2.15,.42,2.15,0x303a3c,.58,.48,false);
  const tube=new THREE.Mesh(new THREE.CylinderGeometry(.76*scale,.76*scale,3.25*scale,20,1,true),glassMat);
  tube.position.set(x,floorY+1.95*scale,z);scene.add(tube);
  const core=new THREE.Mesh(new THREE.CylinderGeometry(.48*scale,.58*scale,2.5*scale,16),new THREE.MeshStandardMaterial({color,emissive:color,emissiveIntensity:.42,transparent:true,opacity:.82,roughness:.28}));
  core.position.set(x,floorY+1.92*scale,z);scene.add(core);
  for(const yy of [floorY+.46,floorY+3.46*scale]){
   const ring=new THREE.Mesh(new THREE.TorusGeometry(.78*scale,.075,8,24),trimMat);ring.rotation.x=Math.PI/2;ring.position.set(x,yy,z);scene.add(ring);
  }
  const lampLight=new THREE.PointLight(color,.55,5,2);lampLight.position.set(x,floorY+2.1*scale,z);scene.add(lampLight);
  return base;
 };
 const consoleDesk=(x,z,rotationY=0)=>{
  const g=new THREE.Group();g.position.set(x,floorY,z);g.rotation.y=rotationY;scene.add(g);
  industrialBox(g,0,1.05,0,3.7,.2,1.15,0x333e40,.55,.48,false);
  for(const dx of [-1.55,1.55])industrialBox(g,dx,.5,0,.14,1,.14,0x1d2729,.65,.42,false);
  for(let i=0;i<3;i++){
   const mon=new THREE.Mesh(new THREE.BoxGeometry(.92,.66,.12),new THREE.MeshStandardMaterial({color:0x101719,metalness:.6,roughness:.32}));
   mon.position.set(-1.05+i*1.05,1.68,-.34);g.add(mon);
   const face=new THREE.Mesh(new THREE.PlaneGeometry(.8,.52),new THREE.MeshBasicMaterial({map:makeTextTexture(['CAM 0'+(i+1),'LIVE FEED'],256,144),side:THREE.DoubleSide}));
   face.position.set(-1.05+i*1.05,1.68,-.27);g.add(face);
  }
  return g;
 };

 // Main atrium: roughly twice the footprint of the old room, with four connected wings.
 makeFloor(0,-6,76,76,0x394142);
 makeFloor(-52,-7,28,50,0x30393a);
 makeFloor(52,-7,28,50,0x30393a);
 makeFloor(0,-57,76,26,0x30383a);
 makeFloor(0,46,76,28,0x333b3d);

 // Outer walls and open archways linking each sector to the central atrium.
 wall(-38,-26.75,.55,wallH,34.5);wall(-38,13.75,.55,wallH,36.5);
 wall(38,-26.75,.55,wallH,34.5);
 // Split the east wall to create a second, dedicated opening straight into Cave Transit.
 wall(38,1.3125,.55,wallH,11.625);wall(38,20.9375,.55,wallH,22.125);
 wall(-66,-7,.55,wallH,50);wall(66,-12.4375,.55,wallH,39.125);wall(66,13.9375,.55,wallH,8.125);
 wall(-52,-32,28,wallH,.55);wall(-52,18,28,wallH,.55);
 wall(52,-32,28,wallH,.55);wall(52,18,28,wallH,.55);

 // North security/power sector, joined through one wide airlock.
 wall(-21,-44,34,wallH,.55);wall(21,-44,34,wallH,.55);
 wall(-38,-57,.55,wallH,26);wall(38,-57,.55,wallH,26);wall(0,-70,76,wallH,.55);
 // South medical/testing sector.
 wall(-21,32,34,wallH,.55);wall(21,32,34,wallH,.55);
 wall(-38,46,.55,wallH,28);wall(38,46,.55,wallH,28);wall(0,60,76,wallH,.55);

 // Roof sections preserve the small shaft opening directly below the mansion hatch.
 const hx=HATCH.halfWidth+.24,z0=HATCH.z-HATCH.halfDepth-.24,z1=HATCH.z+HATCH.halfDepth+.24;
 const roofTiles=[
  [0,(-44+z0)/2,76,z0+44],[0,(z1+32)/2,76,32-z1],
  [(-38-hx)/2,HATCH.z,38-hx,z1-z0],[(hx+38)/2,HATCH.z,38-hx,z1-z0]
 ];
 roofTiles.forEach(([x,z,w,d])=>ceiling(x,z,w,d));
 for(const [x,z,w,d] of [[-52,-7,28,50],[52,-7,28,50],[0,-57,76,26],[0,46,76,28]])ceiling(x,z,w,d);

 // Heavy ceiling trusses, service ducts, cable trays and repeated industrial luminaires.
 for(const z of [-38,-26,-14,-2,10,22]){
  industrialBox(null,0,ceilingY-.52,z,74,.28,.32,0x20292b,.7,.42,false);
 }
 for(const x of [-32,-24,-16,16,24,32]){
  industrialBox(null,x,ceilingY-.68,-6,.24,.24,72,0x1f292a,.65,.48,false);
 }
 for(const x of [-60,-48,48,60]){
  pipe(x,ceilingY-.9,-7,46,'z',.16,x<0?0x647171:0x6a695d);
  pipe(x,ceilingY-1.16,-7,46,'z',.085,0x283436);
 }
 pipe(-20,ceilingY-.8,-6,64,'x',.2,0x596566);
 pipe(20,ceilingY-.8,-6,64,'x',.2,0x596566);
 for(const [x,z] of [[-28,-33],[-10,-33],[10,-33],[28,-33],[-28,-7],[28,-7],[-28,20],[-10,20],[10,20],[28,20],[-27,-57],[27,-57],[-26,46],[26,46]]){
  industrialBox(null,x,wallY,z,.55,wallH-.2,.55,0x293234,.42,.7,true);
  lamp(x,z,0xd7e8e8,1.05,16);
 }
 for(const [x,z] of [[-48,-25],[-48,-7],[-48,11],[48,-25],[48,-7],[48,11],[-20,-57],[20,-57],[-20,46],[20,46]]){
  lamp(x,z,0xffc66b,.82,13);
 }

 // Central circulation lanes and warning markings.
 for(const x of [-34,-30,30,34])strip(x,-6,.16,64,0xd1ad3c);
 for(const z of [-40,-36,24,28])strip(0,z,68,.16,0xd1ad3c);
 for(const z of [-25,-7,11])strip(-52,z,24,.12,0xb18f31),strip(52,z,24,.12,0xb18f31);

 // Primary access gates: containment, research, security and medical wings.
 makeIndustrialDoor(0,-9.5,-7,-1,'Shop');
 makeIndustrialDoor(1,9.5,-7,1,'Storage');
 makeIndustrialDoor(2,-38,-7,-1,'Containment');
 makeIndustrialDoor(3,38,-7,1,'Research');
 gate(4,0,-44,7.8,'Security / Power',1);
 gate(5,0,32,7.8,'Medical / Testing',-1);
 makeIndustrialDoor(6,66,8.5,1,'Cave Airlock');
 makeIndustrialDoor(7,38,8.5,1,'Cave Sector Entrance');

 // WEST: specimen containment. Four sealed glass bays with warning lamps and tanks.
 sign('SECTOR 01 · CONTAINMENT','AUTHORIZED PERSONNEL ONLY',-52,-1.85,-31,0,5.5);
 for(let i=0;i<4;i++){
  const z=-23+i*12,x=-56.5;
  industrialBox(null,x,floorY+.16,z,8,.28,8,0x222d2f,.55,.5,false);
  industrialBox(null,x-4,floorY+1.9,z,.16,3.7,8,0x4b5757,.45,.55,false);
  industrialBox(null,x+4,floorY+1.9,z,.16,3.7,8,0x4b5757,.45,.55,false);
  industrialBox(null,x,floorY+3.78,z,8,.16,8,0x354143,.55,.48,false);
  const pane=new THREE.Mesh(new THREE.BoxGeometry(.08,3.1,6.6),glassMat);pane.position.set(x+3.9,floorY+2,z);scene.add(pane);
  industrialBox(null,x+3.98,floorY+2,z-.18,.06,3.25,.12,0xa0b0ad,.7,.35,false);
  tank(x-1.1,z,.7,i%2?0xa9d5a1:0x8be4e9);
  const warning=new THREE.PointLight(0xff493d,.7,7,2);warning.position.set(x+3.1,floorY+3.6,z-3);scene.add(warning);
  sign('CELL 0'+(i+1),i%2?'OCCUPIED · SEALED':'STATUS · OBSERVATION',x,floorY+4.45,z+4.2,0,2.9);
 }
 // Containment corridor: overhead cages, numbered doors and reinforced supports.
 for(const z of [-28,-16,-4,8,16]){
  industrialBox(null,-64,floorY+1.65,z,.24,3.3,.24,0x687474,.72,.42,false);
  industrialBox(null,-41,floorY+1.65,z,.24,3.3,.24,0x687474,.72,.42,false);
 }
 for(const z of [-25,-13,-1,11]){
  industrialBox(null,-45,floorY+.08,z,.12,.08,7.8,hazard,.1,.7,false);
 }

 // EAST: research and analysis wing with work benches, monitors and specimen cylinders.
 sign('SECTOR 02 · RESEARCH','BIOLOGY / MATERIALS / ANALYSIS',52,-1.85,-31,0,5.5);
 for(let row=0;row<3;row++){
  // Keep the southern research row clear of the straight cave-transit lane.
  const z=row===2?15.2:-23+row*16;
  for(let col=0;col<2;col++){
   const x=44+col*13;
   industrialBox(null,x,floorY+.88,z,4.6,.18,2.1,0x303a3d,.6,.46,false);
   for(const dx of [-1.9,1.9])industrialBox(null,x+dx,floorY+.45,z,.13,.86,.13,0x222c2e,.6,.45,false);
   const monitor=new THREE.Mesh(new THREE.BoxGeometry(1.12,.72,.12),new THREE.MeshStandardMaterial({color:0x11191b,metalness:.62,roughness:.34}));
   monitor.position.set(x,floorY+1.45,z-.62);scene.add(monitor);
   const display=new THREE.Mesh(new THREE.PlaneGeometry(.96,.55),new THREE.MeshBasicMaterial({map:makeTextTexture(['ANALYSIS','RUNNING…'],256,144),side:THREE.DoubleSide}));
   display.position.set(x,floorY+1.45,z-.545);scene.add(display);
  }
  tank(60,z,.62,0x83d9ec);
 }
 // Research server racks with small status lights.
 for(let i=0;i<4;i++){
  const z=-24+i*9,x=63;
  industrialBox(null,x,floorY+1.48,z,1.25,2.9,2.4,0x20292b,.68,.44,false);
  for(let row=0;row<5;row++){
   const led=new THREE.Mesh(new THREE.SphereGeometry(.055,8,6),row%2?glowCyan:glowRed);
   led.position.set(x-.26,floorY+.55+row*.43,z-1.22);scene.add(led);
  }
 }


 // SECTOR 05: a dedicated, straight-through route from the main atrium to the caves.
 sign('SECTOR 05 · CAVE ACCESS','STRAIGHT ROUTE · CRYSTAL CAVERNS',52,floorY+4.45,16.15,Math.PI,7.2);
 strip(53,8.5,26,.22,0x55c9d8);
 strip(53,6.25,26,.10,0x276d76);strip(53,10.75,26,.10,0x276d76);
 for(const x of [42,48,54,60,66,72,78,84,90]){
  const arrow=new THREE.Mesh(new THREE.ConeGeometry(.34,.72,3),glowCyan);
  arrow.rotation.z=-Math.PI/2;arrow.position.set(x,floorY+.105,8.5);scene.add(arrow);
 }
 const caveArchMat=new THREE.MeshStandardMaterial({color:0x26373a,metalness:.7,roughness:.36,emissive:0x0d525b,emissiveIntensity:.42});
 const caveArchGlow=new THREE.MeshStandardMaterial({color:0x6ce8ed,emissive:0x35c9d4,emissiveIntensity:1.55,metalness:.2,roughness:.3});
 const caveAccessArch=x=>{
  for(const z of [5.0,12.0]){
   const post=new THREE.Mesh(new THREE.BoxGeometry(.24,4.15,.24),caveArchMat);
   post.position.set(x,floorY+2.075,z);post.castShadow=true;scene.add(post);
   const beacon=new THREE.PointLight(0x55dce8,.78,8,2);beacon.position.set(x-.12,floorY+3.25,z);scene.add(beacon);
  }
  const lintel=new THREE.Mesh(new THREE.BoxGeometry(.28,.3,7.25),caveArchMat);
  lintel.position.set(x,floorY+4.12,8.5);scene.add(lintel);
  const lightBar=new THREE.Mesh(new THREE.BoxGeometry(.1,.11,6.9),caveArchGlow);
  lightBar.position.set(x-.16,floorY+4.12,8.5);scene.add(lightBar);
 };
 caveAccessArch(37.35);caveAccessArch(64.65);
 sign('CAVE TRANSIT','FOLLOW THE CYAN LIGHTS',36.2,floorY+4.95,8.5,Math.PI/2,5.8);
 sign('CAVE AIRLOCK','OPEN TO ENTER CRYSTAL CAVERNS',64.2,floorY+4.7,8.5,-Math.PI/2,5.2);

 const makeCaveFloor=(x,z,w,d,color)=>{
  const mesh=new THREE.Mesh(new THREE.PlaneGeometry(w,d),new THREE.MeshStandardMaterial({color,roughness:.98,metalness:.02}));
  mesh.rotation.x=-Math.PI/2;mesh.position.set(x,floorY+.006,z);mesh.receiveShadow=true;scene.add(mesh);
  mesh.userData.movementSurface=true;colliders.push(mesh);return mesh;
 };
 makeCaveFloor(78.5,8.5,25,8,0x303638);
 makeCaveFloor(111.5,8.5,43,34,0x272d2e);

 // Reinforced transit tunnel. The route stays open from the airlock into the cavern.
 industrialBox(null,78.5,wallY,4.25,25,wallH,.55,0x343d3f,.18,.94,true);
 industrialBox(null,78.5,wallY,12.75,25,wallH,.55,0x343d3f,.18,.94,true);
 industrialBox(null,78.5,ceilingY,8.5,25,.34,8.9,0x20292b,.42,.7,false);
 for(const x of [70,77,84,89]){
  industrialBox(null,x,floorY+3.5,8.5,.28,.22,8.7,0x647171,.72,.42,false);
  for(const z of [4.3,12.7])industrialBox(null,x,floorY+1.8,z,.2,3.6,.2,0x657270,.7,.42,false);
 }
 const tunnelLight=new THREE.PointLight(0x63dce8,1.35,20,2);
 tunnelLight.position.set(82,floorY+3.5,8.5);scene.add(tunnelLight);

 // Crystal cavern chamber beyond the tunnel.
 industrialBox(null,111.5,wallY,-8.8,43,wallH,.8,0x303637,.04,.98,true);
 industrialBox(null,111.5,wallY,25.8,43,wallH,.8,0x303637,.04,.98,true);
 industrialBox(null,133,wallY,8.5,.8,wallH,34,0x303637,.04,.98,true);
 industrialBox(null,111.5,ceilingY,8.5,43,.42,34,0x202728,.08,.98,false);
 sign('CRYSTAL CAVERNS','MAIN CAVE NETWORK · EXPLORE',111.5,floorY+4.45,24.9,Math.PI,6.2);

 const caveRockMat=new THREE.MeshStandardMaterial({color:0x343b3c,roughness:1});
 const caveCrystalMats=[
  new THREE.MeshStandardMaterial({color:0x43c9da,emissive:0x116c83,emissiveIntensity:.8,metalness:.18,roughness:.24}),
  new THREE.MeshStandardMaterial({color:0x9a7aff,emissive:0x4a2ca1,emissiveIntensity:.7,metalness:.12,roughness:.25})
 ];
 const caveRock=(x,y,z,sx,sy,sz,solid=true)=>{
  const mesh=new THREE.Mesh(new THREE.IcosahedronGeometry(1,1),caveRockMat);
  mesh.position.set(x,y,z);mesh.scale.set(sx,sy,sz);mesh.castShadow=true;mesh.receiveShadow=true;scene.add(mesh);
  if(solid)colliders.push(mesh);return mesh;
 };
 // Uneven rock shoulders frame the chamber without blocking the main walking path.
 for(const x of [94,101,109,117,125,130]){
  caveRock(x,floorY+1.3,-6.8,2.1,2.5,1.8);
  caveRock(x+1.8,floorY+1.0,23.2,2.2,2.0,2.0);
 }
 const spikeXs=[98,108,119,128],spikeZs=[-2,18,-5,19],baseZs=[19,-4,20,-3];
 for(let i=0;i<spikeXs.length;i++){
  const stalactite=new THREE.Mesh(new THREE.ConeGeometry(.72,2.35,7),caveRockMat);
  stalactite.position.set(spikeXs[i],ceilingY-1.42,spikeZs[i]);
  stalactite.rotation.z=Math.PI;stalactite.castShadow=true;scene.add(stalactite);
  const stalagmite=new THREE.Mesh(new THREE.ConeGeometry(.62,1.65,7),caveRockMat);
  stalagmite.position.set(spikeXs[i]+2,floorY+.83,baseZs[i]);
  stalagmite.castShadow=true;scene.add(stalagmite);colliders.push(stalagmite);
 }
 for(let i=0;i<8;i++){
  const x=97+(i%4)*9.1,z=i<4?-4.1:21.1;
  const gem=new THREE.Mesh(new THREE.OctahedronGeometry(.72,0),caveCrystalMats[i%2]);
  gem.position.set(x,floorY+1.45+(i%3)*.25,z);
  gem.scale.set(.72,2.15,.72);gem.rotation.z=(i%2?.18:-.14);gem.castShadow=true;scene.add(gem);
  const glow=new THREE.PointLight(i%2?0xa78cff:0x48d5e5,.82,8,2);
  glow.position.set(x,floorY+2.1,z);scene.add(glow);
 }
 const cavernGlow=new THREE.PointLight(0x4bbed7,1.9,32,2);
 cavernGlow.position.set(109,floorY+3.5,8.5);scene.add(cavernGlow);
 const deepGlow=new THREE.PointLight(0x9274ff,1.25,24,2);
 deepGlow.position.set(125,floorY+2.8,8.5);scene.add(deepGlow);

 // NORTH-WEST: security observation and surveillance control.
 sign('SECURITY CONTROL','CAMERAS / ACCESS / INCIDENT LOG',-20,-1.85,-69,0,5.6);
 consoleDesk(-23,-53,0);consoleDesk(-12,-53,0);
 for(let i=0;i<5;i++)screen(-29+i*5,-1.35,-69.55,0,['CAMERA 0'+(i+1),'SECTOR LIVE']);
 for(const x of [-31,-25,-19,-13])industrialBox(null,x,floorY+1.55,-63,1.1,3.1,2.2,0x1e282a,.65,.42,false);
 // NORTH-EAST: reactor/power control chamber.
 sign('POWER CORE','REACTOR COOLING SYSTEM',20,-1.85,-69,0,5.3);
 const reactor=new THREE.Mesh(new THREE.CylinderGeometry(3.2,3.6,5.1,28,1,true),darkGlass);
 reactor.position.set(20,floorY+2.65,-57);scene.add(reactor);
 const reactorCore=new THREE.Mesh(new THREE.CylinderGeometry(1.45,1.8,4.45,24),new THREE.MeshStandardMaterial({color:0x3eafc0,emissive:0x167b91,emissiveIntensity:.82,transparent:true,opacity:.88,roughness:.24}));
 reactorCore.position.set(20,floorY+2.55,-57);scene.add(reactorCore);
 for(const y of [floorY+.45,floorY+4.9]){
  const ring=new THREE.Mesh(new THREE.TorusGeometry(3.55,.22,10,36),trimMat);ring.rotation.x=Math.PI/2;ring.position.set(20,y,-57);scene.add(ring);
 }
 for(let i=0;i<8;i++){
  const a=i/8*Math.PI*2;
  const x=20+Math.cos(a)*4.1,z=-57+Math.sin(a)*4.1;
  industrialBox(null,x,floorY+2.6,z,.34,4.8,.34,0x465255,.7,.44,false);
 }
 const reactorLight=new THREE.PointLight(0x5bd9f1,2.1,22,2);reactorLight.position.set(20,floorY+2.8,-57);scene.add(reactorLight);
 // Reactor conduits run back into the service wall.
 for(const x of [13,16,24,27])pipe(x,floorY+4.9,-57,16,'x',.15,0x536263);
 for(const z of [-65,-61,-53,-49])pipe(20,floorY+4.8,z,4,'y',.12,0x74817e);

 // SOUTH-WEST: medical and recovery ward.
 sign('SECTOR 03 · MEDICAL','RECOVERY / FIRST RESPONSE',-20,-1.85,59,0,5.5);
 for(let i=0;i<4;i++){
  const x=-29+(i%2)*12,z=39+Math.floor(i/2)*13;
  industrialBox(null,x,floorY+.72,z,5.2,.22,2.2,0x929d9a,.28,.5,false);
  industrialBox(null,x,floorY+1.15,z,4.6,.12,1.75,0xdce5df,.12,.38,false);
  const capsule=new THREE.Mesh(new THREE.CylinderGeometry(.55,.55,2.3,18,1,true),glassMat);
  capsule.rotation.z=Math.PI/2;capsule.position.set(x,floorY+1.95,z);scene.add(capsule);
  const light=new THREE.PointLight(0x8edee1,.38,5,2);light.position.set(x,floorY+2,z);scene.add(light);
 }
 for(let i=0;i<4;i++){
  const x=-34+i*7;
  industrialBox(null,x,floorY+1.35,57,1.2,2.6,1.2,0x3d4748,.58,.46,false);
  screen(x,floorY+2.55,56.35,0,['PATIENT FILE','STABLE']);
 }
 // SOUTH-EAST: specimen processing and equipment storage.
 sign('SECTOR 04 · PROCESSING','EQUIPMENT / SAMPLE HANDLING',20,-1.85,59,0,5.5);
 for(let i=0;i<4;i++){
  const x=12+i*7,z=40;
  industrialBox(null,x,floorY+1.05,z,2.2,2.1,2.5,0x353f41,.62,.44,false);
  industrialBox(null,x,floorY+2.18,z,2.28,.12,2.58,hazard,.12,.58,false);
  const bin=new THREE.Mesh(new THREE.BoxGeometry(1.05,.72,1.1),darkGlass);bin.position.set(x,floorY+.58,z);scene.add(bin);
 }
 for(const [x,z] of [[13,52],[20,52],[27,52],[34,52],[13,57],[20,57],[27,57],[34,57]]){
  industrialBox(null,x,floorY+.85,z,1.65,1.65,1.65,0x424a48,.16,.9,false);
  industrialBox(null,x,floorY+1.7,z,1.72,.1,1.72,0x8a7130,.18,.72,false);
 }

 // Retain the playable shop, storage, voting and physical PC systems in the central atrium.
 makeShopShowcases();
 for(let i=0;i<5;i++){
  const shelfX=43+(i%2)*10,shelfZ=-23+Math.floor(i/2)*12;
  industrialBox(null,shelfX,floorY+1.05,shelfZ,1.75,.16,2.1,0x343b3b,.38,.7,false);
  industrialBox(null,shelfX,floorY+2.05,shelfZ,1.75,.13,2.1,0x343b3b,.38,.7,false);
  industrialBox(null,shelfX,floorY+.55,shelfZ,1.9,.95,2.25,0x515451,.1,.9,false);
 }
 makeVotingBoard('BE THE MONSTER / GAME MODES',-4.5,2.95,-22.15,0,MODES.map(m=>({label:m[0].toUpperCase(),action:{type:'setMode',mode:m[1]}})));
 makeVotingBoard('MAP SELECTION',4.5,2.95,-22.15,0,MAPS.map(m=>({label:m.toUpperCase(),action:{type:'setMap',map:m}})));
 makeVotingBoard('SUBMIT YOUR VOTE',0,2.95,9.05,Math.PI,[{label:'SUBMIT VOTE',action:{type:'vote'}},{label:'PLAY MENU',action:{type:'page',page:'play'}}]);

 // Large facility ID signs, pipe runs and low service lights make each corridor readable.
 sign('LUCID RESEARCH COMPLEX','SUBLEVEL 07 · RESTRICTED ACCESS',0,-1.7,-43.55,0,7.8);
 sign('AUTHORIZED STAFF ONLY','KEEP CLEAR OF AIRLOCKS',0,-1.7,31.55,Math.PI,5.8);
 for(const side of [-1,1]){
  const x=side*35.5;
  pipe(x,floorY+4.9,-6,62,'z',.18,0x697574);
  for(const z of [-34,-22,-10,2,14])industrialBox(null,x,floorY+.08,z,1.2,.12,2.4,0x222a2b,.58,.46,false);
 }
 for(const [x,z] of [[-35,-37],[35,-37],[-35,25],[35,25],[-63,-29],[63,-29],[-63,15],[63,15]]){
  const beacon=new THREE.PointLight(0xffb95e,.46,8,2);beacon.position.set(x,floorY+3.6,z);scene.add(beacon);
 }

 updateComputerScreen();
}
function updateHatchAndDoors(dt){
 if(hatchPanelPivot){
  const target=hatchOpen?-1.34:0;
  hatchPanelPivot.rotation.x+= (target-hatchPanelPivot.rotation.x)*Math.min(1,dt*4.2);
 }
 industrialDoors.forEach(door=>{
  const target=door.open?(door.side<0?-1.25:1.25):0;
  door.angle+=(target-door.angle)*Math.min(1,dt*4.0);
  door.pivot.rotation.y=door.angle;
 });
}

function makeArena(){
 scene.background=new THREE.Color(0x030907);scene.fog=new THREE.FogExp2(0x07100c,.026);
 const floorMaterial=new THREE.MeshStandardMaterial({color:0x17211a,roughness:1});
 const hx=HATCH.halfWidth+.16,hz0=HATCH.z-HATCH.halfDepth-.16,hz1=HATCH.z+HATCH.halfDepth+.16;
 const floorTiles=[
  [0,(-45+hz0)/2,90,hz0+45],
  [0,(hz1+45)/2,90,45-hz1],
  [(-45-hx)/2,HATCH.z,45-hx,hz1-hz0],
  [(hx+45)/2,HATCH.z,45-hx,hz1-hz0]
 ];
 floorTiles.forEach(([x,z,w,d])=>{const floor=new THREE.Mesh(new THREE.PlaneGeometry(w,d),floorMaterial);floor.rotation.x=-Math.PI/2;floor.receiveShadow=true;floor.position.set(x,-.04,z);scene.add(floor);floor.userData.movementSurface=true;colliders.push(floor)});
 mansionAmbientLight=new THREE.HemisphereLight(0x879aab,0x111912,.7);scene.add(mansionAmbientLight);
 mansionMoonLight=new THREE.DirectionalLight(0xa6c2df,.62);mansionMoonLight.position.set(-8,18,9);mansionMoonLight.castShadow=true;mansionMoonLight.shadow.mapSize.set(1024,1024);scene.add(mansionMoonLight);
 makeMansionEnvironment();
 makeHatchEntrance();
 lobbyGroup=new THREE.Group();scene.add(lobbyGroup);
 makeComputer();addLobbyDestinations();makeUndergroundIndustrialLobby();
 lobbyGroup.visible=!tutorialActive;
 const ring=new THREE.Mesh(new THREE.RingGeometry(1.2,1.28,48),new THREE.MeshBasicMaterial({color:0xc8ff75,side:THREE.DoubleSide}));
 ring.rotation.x=-Math.PI/2;ring.position.set(0,.015,-5.7);lobbyGroup.add(ring);
}

function addComputerTarget(mesh,action,dynamic=false,parent=null){
 mesh.userData.action=action;(parent||lobbyGroup||scene).add(mesh);computerTargets.push(mesh);
 if(dynamic)computerDynamicTargets.push(mesh);
 return mesh;
}
const computerDynamicTargets=[];
function clearComputerDynamicTargets(){
 for(const mesh of computerDynamicTargets){mesh.parent?.remove(mesh);mesh.geometry?.dispose();mesh.material?.map?.dispose();mesh.material?.dispose()}
 computerDynamicTargets.length=0;
 for(let i=computerTargets.length-1;i>=0;i--)if(computerTargets[i].userData.dynamic)computerTargets.splice(i,1);
}
function makeComputerButton(label,x,y,w,action){
 const mesh=new THREE.Mesh(new THREE.PlaneGeometry(w,.34),new THREE.MeshBasicMaterial({map:makeTextTexture([label],512,180),side:THREE.DoubleSide}));
 mesh.position.set(x,y,-5.49);mesh.userData.dynamic=true;
 return addComputerTarget(mesh,action,true,computerRig);
}
function makeKeyboardKey(label,x,z,action){
 const cap=new THREE.Mesh(new THREE.BoxGeometry(.245,.085,.225),new THREE.MeshStandardMaterial({color:0x566260,metalness:.26,roughness:.52}));
 cap.position.set(x,1.16,z);cap.castShadow=true;computerRig.add(cap);
 const legend=new THREE.Mesh(new THREE.PlaneGeometry(.205,.175),new THREE.MeshBasicMaterial({map:makeTextTexture([label],256,144),side:THREE.DoubleSide}));
 legend.rotation.x=-Math.PI/2;legend.position.set(x,1.205,z);addComputerTarget(legend,{type:'computerKey',key:action},false,computerRig);
}
function makeComputer(){
 // Corner workstation: grip-drag the desk mouse to move the screen cursor; trigger to click.
 computerRig=new THREE.Group();computerRig.position.set(4.0,0,2.0);computerRig.rotation.y=-Math.PI*.75;lobbyGroup.add(computerRig);
 const deskTop=new THREE.Mesh(new THREE.BoxGeometry(4.2,.18,1.72),new THREE.MeshStandardMaterial({color:0x30393a,metalness:.48,roughness:.58}));
 deskTop.position.set(0,1.02,-5.15);deskTop.castShadow=true;computerRig.add(deskTop);
 for(const x of [-1.65,1.65]){
  const leg=new THREE.Mesh(new THREE.BoxGeometry(.16,1.0,.16),new THREE.MeshStandardMaterial({color:0x252d2e,metalness:.62,roughness:.48}));
  leg.position.set(x,.49,-5.15);computerRig.add(leg);
 }
 const stem=new THREE.Mesh(new THREE.BoxGeometry(.24,.78,.24),new THREE.MeshStandardMaterial({color:0x65706e,metalness:.62,roughness:.38}));
 stem.position.set(0,1.53,-5.8);computerRig.add(stem);
 const frame=new THREE.Mesh(new THREE.BoxGeometry(3.8,2.25,.24),new THREE.MeshStandardMaterial({color:0x151c1d,metalness:.55,roughness:.42}));
 frame.position.set(0,2.53,-5.8);frame.castShadow=true;computerRig.add(frame);
 computerScreen=new THREE.Mesh(new THREE.PlaneGeometry(3.52,1.96),new THREE.MeshBasicMaterial({map:makeTextTexture(['PRIMAL CONTROL TERMINAL','ROOM CODE: LOADING','GRIP MOUSE · TRIGGER TO CLICK']),side:THREE.DoubleSide}));
 computerScreen.position.set(0,2.53,-5.665);computerRig.add(computerScreen);
 [['PLAY',-1.35,'play'],['SHOP',-.45,'shop'],['CAVES',.45,'caves'],['ADMIN',1.35,'admin']].forEach(([label,x,page])=>{
  const key=new THREE.Mesh(new THREE.BoxGeometry(.76,.11,.32),new THREE.MeshStandardMaterial({color:0x4c5857,metalness:.42,roughness:.48}));
  key.position.set(x,3.1,-5.6);computerRig.add(key);
  const top=new THREE.Mesh(new THREE.PlaneGeometry(.68,.25),new THREE.MeshBasicMaterial({map:makeTextTexture([label],320,140),side:THREE.DoubleSide}));
  top.position.set(x,3.16,-5.59);addComputerTarget(top,{type:'page',page},false,computerRig);
 });
 const rows=[
  {z:-5.72,keys:['1','2','3','4','5','6','7','8','9','0'],start:-1.84,step:.255},
  {z:-5.43,keys:['Q','W','E','R','T','Y','U','I','O','P'],start:-1.84,step:.255},
  {z:-5.14,keys:['A','S','D','F','G','H','J','K','L'],start:-1.71,step:.255},
  {z:-4.85,keys:['Z','X','C','V','B','N','M','BKSP','ENTER'],start:-1.71,step:.255}
 ];
 for(const row of rows)row.keys.forEach((key,i)=>makeKeyboardKey(key,row.start+i*row.step,row.z,key));
 const hotkeys=[['F1',-1.5,'F1'],['F2',-.95,'F2'],['F3',-.4,'F3'],['F4',.15,'F4'],['MODE',.7,'MODE'],['MAP',1.2,'MAP'],['VOTE',1.72,'VOTE']];
 hotkeys.forEach(([label,x,key])=>makeKeyboardKey(label,x,-5.94,key));
 computerMousePad=new THREE.Mesh(new THREE.BoxGeometry(1.12,.035,.84),new THREE.MeshStandardMaterial({color:0x101718,roughness:.9}));
 computerMousePad.position.set(1.22,1.125,-4.98);computerRig.add(computerMousePad);
 const padEdge=new THREE.Mesh(new THREE.BoxGeometry(1.17,.025,.89),new THREE.MeshStandardMaterial({color:0x758080,metalness:.25,roughness:.58}));
 padEdge.position.set(1.22,1.105,-4.98);computerRig.add(padEdge);
 computerMouse=new THREE.Group();computerRig.add(computerMouse);computerMouse.position.set(1.22,1.225,-4.98);
 const shell=new THREE.Mesh(new THREE.SphereGeometry(.19,16,12),new THREE.MeshStandardMaterial({color:0x202728,metalness:.24,roughness:.45}));
 shell.scale.set(.83,.34,1.2);shell.castShadow=true;computerMouse.add(shell);
 const split=new THREE.Mesh(new THREE.BoxGeometry(.012,.012,.34),new THREE.MeshStandardMaterial({color:0x667170,metalness:.35,roughness:.45}));
 split.position.set(0,.067,-.025);computerMouse.add(split);
 const wheel=new THREE.Mesh(new THREE.CylinderGeometry(.035,.035,.045,10),new THREE.MeshStandardMaterial({color:0xa8b1ae,metalness:.5,roughness:.32}));
 wheel.rotation.z=Math.PI/2;wheel.position.set(0,.074,-.005);computerMouse.add(wheel);
 const leftButton=new THREE.Mesh(new THREE.BoxGeometry(.105,.025,.2),new THREE.MeshStandardMaterial({color:0x333d3e,roughness:.5}));
 leftButton.position.set(-.065,.07,-.105);computerMouse.add(leftButton);
 const rightButton=leftButton.clone();rightButton.position.x=.065;computerMouse.add(rightButton);
 computerCursor=new THREE.Mesh(new THREE.RingGeometry(.045,.065,14),new THREE.MeshBasicMaterial({color:0xf5ffe4,side:THREE.DoubleSide,depthTest:false}));
 computerCursor.position.set(0,2.53,-5.445);computerRig.add(computerCursor);computerCursor.renderOrder=10;
 updateComputerScreen();updateComputerMouseCursor();
}
function addLobbyDestinations(){
 for(const dest of PORTAL_DESTINATIONS){
  const postMat=new THREE.MeshStandardMaterial({color:0x46534a,roughness:.9});
  const left=new THREE.Mesh(new THREE.BoxGeometry(.28,4,.35),postMat);left.position.set(dest.x-1.42,2,dest.z);lobbyGroup.add(left);
  const right=left.clone();right.position.x=dest.x+1.42;lobbyGroup.add(right);
  const lintel=new THREE.Mesh(new THREE.BoxGeometry(3.1,.3,.38),postMat);lintel.position.set(dest.x,4,dest.z);lobbyGroup.add(lintel);
  const glow=new THREE.Mesh(new THREE.PlaneGeometry(2.5,3.55),new THREE.MeshBasicMaterial({color:dest.color,transparent:true,opacity:.22,side:THREE.DoubleSide}));
  glow.position.set(dest.x,1.93,dest.z+.02);lobbyGroup.add(glow);
  const label=new THREE.Mesh(new THREE.PlaneGeometry(2.4,.62),new THREE.MeshBasicMaterial({map:makeTextTexture([dest.title,'ENTER WITH CONTROLLER'],512,180),side:THREE.DoubleSide}));
  label.position.set(dest.x,4.52,dest.z+.04);lobbyGroup.add(label);
  const trigger=new THREE.Mesh(new THREE.PlaneGeometry(2.35,3.4),new THREE.MeshBasicMaterial({map:makeTextTexture([dest.title,'OPEN SECTION'],512,220),transparent:true,opacity:.9,side:THREE.DoubleSide}));
  trigger.position.set(dest.x,1.93,dest.z-.01);
  addComputerTarget(trigger,{type:'page',page:dest.page});
 }
}
function updateComputerScreen(){
 if(!computerScreen)return;
 clearComputerDynamicTargets();
 const balance='LC '+(profile.lucidCoins||0)+'  HC '+(profile.hollowCoins||0)+'  LD '+(profile.lucidDiamonds||0);
 let lines=['PRIMAL UNDERGROUND TERMINAL',balance,'ROOM CODE '+(room?.code||'SOLO')+' · '+(room?.players?.length||1)+'/12 PLAYERS'];
 if(computerPage==='play'){
  lines.push('MODE: '+mode.toUpperCase(),'MAP: '+map,'ROOM CODE: '+(room?.code||'SOLO'),'TYPE A CODE BELOW TO JOIN A FRIEND');
  if(computerTypingBuffer)lines.push('JOIN CODE: '+computerTypingBuffer);
  if(computerStatusMessage)lines.push(computerStatusMessage);
  makeComputerButton('NEXT MODE',-1.05,2.0,1.0,{type:'nextMode'});
  makeComputerButton('NEXT MAP',0,2.0,1.0,{type:'nextMap'});
  makeComputerButton('SUBMIT VOTE',1.05,2.0,1.0,{type:'vote'});
  makeComputerButton('JOIN ROOM',0,1.72,1.15,{type:'joinRoom'});
 }else if(computerPage==='shop'){
  lines.push('COSMETICS · OWNED ITEMS EQUIP FREE','Tap a cosmetic to buy or equip it.');
  COSMETICS.forEach((item,i)=>{
   const x=-1.05+(i%3)*1.05,y=2.05-Math.floor(i/3)*.48;
   const owned=(profile.ownedCosmetics||['classic']).includes(item.id);
   makeComputerButton((owned?'EQUIP ':'BUY ')+item.name.toUpperCase()+' '+(owned?'':item.price),x,y,.98,{type:'cosmetic',id:item.id});
  });
  const equipped=COSMETICS.find(c=>c.id===profile.equippedCosmetic);
  if(equipped)lines.push('EQUIPPED: '+equipped.name);
 }else if(computerPage==='caves'){
  lines.push('CAVE SUPPLIES · BUY WITH YOUR COINS','Supplies are added to your cave backpack.');
  CAVE_SUPPLIES.forEach((item,i)=>{
   const x=-1.05+(i%3)*1.05,y=2.05-Math.floor(i/3)*.48;
   const count=profile.caveItems?.[item.id]||0;
   makeComputerButton(item.name.toUpperCase()+' '+item.price+' · OWN '+count,x,y,.98,{type:'caveItem',id:item.id});
  });
  lines.push('OWNED: '+CAVE_SUPPLIES.reduce((sum,item)=>sum+(profile.caveItems?.[item.id]||0),0)+' SUPPLIES');
 }else if(computerPage==='admin'){
  if(adminState.unlocked){
   lines.push('ADMIN ACCESS VERIFIED','THREE SERVER KEYS ACCEPTED','This session has admin authorization.');
   makeComputerButton('LOCK ADMIN',0,1.75,1.2,{type:'adminLock'});
  }else{
   const count=adminState.keys[adminState.keyIndex]?.length||0;
   lines.push('TRIPLE-KEY ADMIN ACCESS','KEY '+(adminState.keyIndex+1)+' OF 3 · '+count+'/12 DIGITS',adminState.pending?'VERIFYING KEYS...':(adminState.message||'Enter each 12-digit key in order.'));
   const xs=[-1.12,-.56,0,.56,1.12];
   for(let digit=0;digit<10;digit++){
    const x=xs[digit%5],y=digit<5?2.36:1.93;
    makeComputerButton(String(digit),x,y,.42,{type:'adminDigit',digit:String(digit)});
   }
   makeComputerButton('DELETE',-.68,1.58,.65,{type:'adminBack'});
   makeComputerButton('RESET',0,1.58,.65,{type:'adminReset'});
   makeComputerButton('BACK',.68,1.58,.65,{type:'page',page:'play'});
  }
 }
 const old=computerScreen.material.map;
 computerScreen.material.map=makeTextTexture(lines);computerScreen.material.needsUpdate=true;old?.dispose();
}

function updateComputerMouseCursor(){
 if(!computerRig||!computerMouse||!computerCursor)return;
 const xMin=.66,xMax=1.78,zMin=-5.37,zMax=-4.59;
 const u=THREE.MathUtils.clamp((computerMouse.position.x-xMin)/(xMax-xMin),0,1);
 const v=THREE.MathUtils.clamp((computerMouse.position.z-zMin)/(zMax-zMin),0,1);
 computerCursor.position.set(-1.58+u*3.16,3.32-v*1.58,-5.445);
}
function isInsideGroup(object,parent){
 for(let node=object;node;node=node.parent)if(node===parent)return true;
 return false;
}
function handleComputerKey(key){
 if(key==='F1'){openComputerPage('play');return}
 if(key==='F2'){openComputerPage('shop');return}
 if(key==='F3'){openComputerPage('caves');return}
 if(key==='F4'){openComputerPage('admin');return}
 if(key==='MODE'){const idx=MODES.findIndex(x=>x[1]===mode);mode=MODES[(idx+1+MODES.length)%MODES.length][1];}
 else if(key==='MAP'){const idx=MAPS.indexOf(map);map=MAPS[(idx+1+MAPS.length)%MAPS.length];}
 else if(key==='VOTE'){send('vote',{mode,map});}
 else if(key==='ENTER'){submitRoomJoin();}
 else if(key==='BKSP'){computerTypingBuffer=computerTypingBuffer.slice(0,-1);}
 else if(/^[A-Z0-9]$/.test(key)){computerTypingBuffer=(computerTypingBuffer+key).slice(-20);}
 updateComputerScreen();
}
function submitRoomJoin(){
 const code=computerTypingBuffer.trim().toUpperCase();
 if(!/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/.test(code)){computerStatusMessage='ENTER A VALID 6-CHARACTER CODE';updateComputerScreen();return}
 computerStatusMessage='JOINING '+code+'...';updateComputerScreen();send('switchRoom',{code});
}
function executeComputerAction(action){
 if(action.type==='page')openComputerPage(action.page);
 else if(action.type==='nextMode'){const idx=MODES.findIndex(x=>x[1]===mode);mode=MODES[(idx+1+MODES.length)%MODES.length][1];updateComputerScreen();}
 else if(action.type==='nextMap'){const idx=MAPS.indexOf(map);map=MAPS[(idx+1+MAPS.length)%MAPS.length];updateComputerScreen();}
 else if(action.type==='setMode'){mode=action.mode;updateComputerScreen();status('Mode selected: '+mode.replaceAll('_',' ').toUpperCase());}
 else if(action.type==='setMap'){map=action.map;updateComputerScreen();status('Map selected: '+map);}
 else if(action.type==='vote'){send('vote',{mode,map});computerStatusMessage='VOTE SUBMITTED';updateComputerScreen();}
 else if(action.type==='joinRoom')submitRoomJoin();
 else if(action.type==='hatchToggle')toggleHatch();
 else if(action.type==='doorToggle')toggleIndustrialDoor(action.index);
 else if(action.type==='cosmetic')purchaseCosmetic(action.id);
 else if(action.type==='caveItem')purchaseCaveItem(action.id);
 else if(action.type==='adminDigit')enterAdminDigit(action.digit);
 else if(action.type==='adminBack'){
  if(!adminState.pending&&!adminState.unlocked){if(adminState.keys[adminState.keyIndex].length)adminState.keys[adminState.keyIndex]=adminState.keys[adminState.keyIndex].slice(0,-1);else if(adminState.keyIndex>0){adminState.keyIndex--;adminState.keys[adminState.keyIndex]=adminState.keys[adminState.keyIndex].slice(0,-1)}updateComputerScreen()}
 }else if(action.type==='adminReset')resetAdminEntry('All three keys cleared.');
 else if(action.type==='adminLock'){send('adminLock');adminState.unlocked=false;resetAdminEntry('Admin session locked.')}
 else if(action.type==='computerKey')handleComputerKey(action.key);
}
function handleBoardInput(){
 const session=renderer.xr.getSession();if(!session||!lobbyReady)return;
 hands.forEach((controller,i)=>{
  const source=session.inputSources[i],buttons=source?.gamepad?.buttons||[];
  const gripDown=!!buttons[1]?.pressed;
  if(computerRig&&computerMouse&&gripDown&&!mouseGripWasDown[i]&&mouseHeldBy===-1){
   computerRig.updateMatrixWorld(true);
   const localHand=computerRig.worldToLocal(controllerWorldPosition(controller));
   if(Math.hypot(localHand.x-computerMouse.position.x,localHand.z-computerMouse.position.z)<.62&&Math.abs(localHand.y-computerMouse.position.y)<.8)mouseHeldBy=i;
  }
  if(mouseHeldBy===i&&gripDown){
   computerRig.updateMatrixWorld(true);
   const localHand=computerRig.worldToLocal(controllerWorldPosition(controller));
   computerMouse.position.x=THREE.MathUtils.clamp(localHand.x,.66,1.78);
   computerMouse.position.y=1.225;
   computerMouse.position.z=THREE.MathUtils.clamp(localHand.z,-5.37,-4.59);
   updateComputerMouseCursor();
  }
  if(mouseHeldBy===i&&!gripDown)mouseHeldBy=-1;
  mouseGripWasDown[i]=gripDown;
  const down=!!buttons[0]?.pressed;
  if(down&&!triggerWasDown[i]){
   let hit=null;
   if(mouseHeldBy===i&&computerRig&&computerCursor){
    computerRig.updateMatrixWorld(true);
    const origin=computerRig.localToWorld(new THREE.Vector3(computerCursor.position.x,computerCursor.position.y,-5.43));
    const direction=new THREE.Vector3(0,0,-1).applyQuaternion(computerRig.getWorldQuaternion(new THREE.Quaternion())).normalize();
    raycaster.set(origin,direction);raycaster.far=3.5;
    const screenTargets=computerTargets.filter(target=>isInsideGroup(target,computerRig));
    hit=raycaster.intersectObjects(screenTargets,false)[0]?.object||null;
   }else{
    const origin=controller.getWorldPosition(new THREE.Vector3());
    const direction=controller.getWorldDirection(new THREE.Vector3());
    raycaster.set(origin,direction);raycaster.far=9;
    hit=raycaster.intersectObjects(computerTargets,false)[0]?.object||null;
   }
   if(hit){
    const action=hit.userData.action||{};
    if(tutorialHudTimer>0&&tutorialHud){tutorialHud.visible=false;tutorialHudTimer=0}
    executeComputerAction(action);
    pulseController(i,.32,45);
   }
  }
  triggerWasDown[i]=down;
 });
}
function openComputerPage(page){
 computerPage=['play','shop','caves','admin'].includes(page)?page:'play';
 if(page==='admin'&&!adminState.unlocked){adminState.message='Three separate keys are required.';adminState.keys=['','',''];adminState.keyIndex=0;adminState.pending=false;}
 updateComputerScreen();
}
function resetAdminEntry(message=''){
 adminState.keys=['','',''];adminState.keyIndex=0;adminState.pending=false;adminState.message=message;updateComputerScreen();
}
function enterAdminDigit(digit){
 if(adminState.pending||adminState.unlocked||adminState.keyIndex>2)return;
 const current=adminState.keys[adminState.keyIndex];
 if(current.length>=12)return;
 adminState.keys[adminState.keyIndex]=current+digit;
 if(adminState.keys[adminState.keyIndex].length===12){
  if(adminState.keyIndex<2)adminState.keyIndex++;
  else{
   adminState.pending=true;adminState.message='';send('adminUnlock',{keys:adminState.keys});
  }
 }
 updateComputerScreen();
}
function syncProfile(){
 saveProfile();send('profile',{profile});updateComputerScreen();syncLocalAvatar();
}
function purchaseCosmetic(id){
 const item=COSMETICS.find(x=>x.id===id);if(!item)return;
 profile.ownedCosmetics=profile.ownedCosmetics||['classic'];
 if(profile.ownedCosmetics.includes(id)){profile.equippedCosmetic=id;syncProfile();status(item.name+' equipped!');return}
 if((profile[item.currency]||0)<item.price){status('Not enough '+item.currency+' for '+item.name+'.');return}
 profile[item.currency]-=item.price;profile.ownedCosmetics.push(id);profile.equippedCosmetic=id;
 syncProfile();status('Purchased '+item.name+'!');
}
function purchaseCaveItem(id){
 const item=CAVE_SUPPLIES.find(x=>x.id===id);if(!item)return;
 if((profile[item.currency]||0)<item.price){status('Not enough '+item.currency+' for '+item.name+'.');return}
 profile[item.currency]-=item.price;profile.caveItems=profile.caveItems||{};profile.caveItems[id]=(profile.caveItems[id]||0)+1;
 syncProfile();status('Bought '+item.name+'. Owned: '+profile.caveItems[id]);
}
function makeLeglessCharacter(color=0x9c6a48,monsterIndex=-1){
 const info=monsterIndex>=0?MONSTERS[monsterIndex]:null;
 if(info)color=info[4];
 const g=new THREE.Group(),mat=new THREE.MeshStandardMaterial({color,roughness:.92});
 const body=new THREE.Mesh(new THREE.CapsuleGeometry(.3,.7,7,12),mat);body.position.y=.80;body.castShadow=true;g.add(body);
 const belly=new THREE.Mesh(new THREE.SphereGeometry(.24,14,10),new THREE.MeshStandardMaterial({color:new THREE.Color(color).multiplyScalar(.82),roughness:1}));
 belly.position.set(0,.70,-.18);belly.scale.set(1,.9,.42);g.add(belly);
 const headGroup=new THREE.Group();headGroup.name='head';headGroup.position.set(0,1.55,-.03);
 const head=new THREE.Mesh(new THREE.SphereGeometry(.29,18,14),mat);head.castShadow=true;headGroup.add(head);
 const muzzleMat=new THREE.MeshStandardMaterial({color:0x684a41,roughness:1});
 const muzzle=new THREE.Mesh(new THREE.SphereGeometry(.18,14,11),muzzleMat);muzzle.position.set(0,-.10,-.24);muzzle.scale.set(1,.76,.8);headGroup.add(muzzle);
 const nose=new THREE.Mesh(new THREE.SphereGeometry(.067,10,8),new THREE.MeshStandardMaterial({color:0x342622,roughness:.8}));
 nose.position.set(0,-.045,-.39);nose.scale.set(1,.68,.58);headGroup.add(nose);
 const mouth=new THREE.Mesh(new THREE.TorusGeometry(.09,.012,5,16,Math.PI),new THREE.MeshBasicMaterial({color:0x281a17}));
 mouth.position.set(0,-.205,-.365);mouth.rotation.z=Math.PI;headGroup.add(mouth);
 for(const side of [-1,1]){
  const eyeSocket=new THREE.Mesh(new THREE.SphereGeometry(.075,10,8),new THREE.MeshStandardMaterial({color:0x46332d}));
  eyeSocket.position.set(side*.105,.075,-.232);eyeSocket.scale.set(1,.8,.42);headGroup.add(eyeSocket);
  const eye=new THREE.Mesh(new THREE.SphereGeometry(.043,10,8),new THREE.MeshStandardMaterial({color:0xffe6bf}));
  eye.position.set(side*.105,.075,-.263);headGroup.add(eye);
  const pupil=new THREE.Mesh(new THREE.SphereGeometry(.021,8,8),new THREE.MeshBasicMaterial({color:0x111111}));
  pupil.position.set(side*.105,.075,-.285);headGroup.add(pupil);
  const ear=new THREE.Mesh(new THREE.SphereGeometry(.105,12,9),mat);ear.position.set(side*.28,.02,.015);headGroup.add(ear);
  const innerEar=new THREE.Mesh(new THREE.SphereGeometry(.057,9,7),new THREE.MeshStandardMaterial({color:0x704c42}));
  innerEar.position.set(side*.285,.02,-.058);headGroup.add(innerEar);
  const brow=new THREE.Mesh(new THREE.CapsuleGeometry(.025,.12,3,7),new THREE.MeshStandardMaterial({color:0x50372c}));
  brow.position.set(side*.105,.155,-.255);brow.rotation.z=side*-.14;headGroup.add(brow);
 }
 // Short crown fur tufts make the baboon silhouette more recognisable.
 for(let i=0;i<3;i++){
  const tuft=new THREE.Mesh(new THREE.ConeGeometry(.055,.19,7),mat);
  tuft.position.set((i-1)*.075,.28,.015);tuft.rotation.z=(i-1)*-.28;headGroup.add(tuft);
 }
 g.add(headGroup);g.userData.faceGroup=headGroup;
 const arms={};
 for(const [side,name] of [[-1,'leftArm'],[1,'rightArm']]){
  const armGroup=new THREE.Group();armGroup.name=name;
  armGroup.position.set(side*.49,1.08,-.02);
  const upper=new THREE.Mesh(new THREE.CapsuleGeometry(.16,.42,7,10),mat);
  upper.position.set(0,-.22,0);upper.castShadow=true;armGroup.add(upper);
  const elbow=new THREE.Mesh(new THREE.SphereGeometry(.145,12,10),mat);elbow.position.set(0,-.45,0);armGroup.add(elbow);
  const forearm=new THREE.Mesh(new THREE.CapsuleGeometry(.13,.36,7,10),mat);
  forearm.position.set(0,-.63,-.005);forearm.castShadow=true;armGroup.add(forearm);
  const palm=new THREE.Mesh(new THREE.SphereGeometry(.155,12,10),mat);
  palm.position.set(0,-.84,-.025);palm.scale.set(1,.82,.72);armGroup.add(palm);
  // Three straight fingers, each built as one attached piece with a palm-overlapping knuckle.
  for(let finger=0;finger<3;finger++){
   const x=(finger-1)*.085;
   const fingerGroup=new THREE.Group();
   fingerGroup.position.set(x,-.93,-.085);
   const knuckle=new THREE.Mesh(new THREE.SphereGeometry(.03,9,7),mat);
   knuckle.position.set(0,-.012,0);fingerGroup.add(knuckle);
   const fingerMesh=new THREE.Mesh(new THREE.CapsuleGeometry(.025,.105,5,8),mat);
   fingerMesh.position.set(0,-.075,0);fingerGroup.add(fingerMesh);
   armGroup.add(fingerGroup);
  }
  // One continuous thumb, rooted inside the palm so it cannot float away.
  const thumb=new THREE.Group();thumb.position.set(side*.115,-.88,-.075);
  const thumbKnuckle=new THREE.Mesh(new THREE.SphereGeometry(.032,9,7),mat);
  thumbKnuckle.position.set(0,-.01,0);thumb.add(thumbKnuckle);
  const thumbMesh=new THREE.Mesh(new THREE.CapsuleGeometry(.027,.105,5,8),mat);
  thumbMesh.position.set(side*.035,-.065,0);thumbMesh.rotation.z=side*.48;
  thumb.add(thumbMesh);armGroup.add(thumb);
  const wristBand=new THREE.Mesh(new THREE.TorusGeometry(.142,.026,7,18),new THREE.MeshStandardMaterial({color:monsterIndex>=0?0x34313c:0x3eaaa0,roughness:.7}));
  wristBand.position.set(0,-.76,0);wristBand.rotation.x=Math.PI/2;armGroup.add(wristBand);
  g.add(armGroup);arms[name]=armGroup;
  const shoulder=new THREE.Mesh(new THREE.SphereGeometry(.19,12,10),mat);shoulder.position.set(side*.46,1.08,-.02);g.add(shoulder);
  for(let tuft=0;tuft<3;tuft++){
   const fur=new THREE.Mesh(new THREE.ConeGeometry(.045,.15,6),mat);
   fur.position.set(side*(.42+tuft*.055),1.22,-.015+tuft*.035);fur.rotation.z=side*.45;fur.rotation.x=-.25;g.add(fur);
  }
  armGroup.userData.restDirection=new THREE.Vector3(0,-1,0);armGroup.userData.restLength=.94;
 }
 // Curled tail adds a readable silhouette without adding legs.
 const tailCurve=new THREE.CatmullRomCurve3([
  new THREE.Vector3(0,.88,.22),new THREE.Vector3(.08,.57,.45),new THREE.Vector3(.25,.36,.66),
  new THREE.Vector3(.42,.48,.83),new THREE.Vector3(.38,.72,.95)
 ]);
 const tail=new THREE.Mesh(new THREE.TubeGeometry(tailCurve,24,.065,8,false),mat);tail.castShadow=true;g.add(tail);g.userData.tail=tail;
 if(info){
  const accent=new THREE.MeshStandardMaterial({color:0xc8ff75,roughness:.7});
  if([1,9,16,18].includes(monsterIndex)){
   const hornGeo=new THREE.ConeGeometry(.12,.34,7);
   for(const side of [-1,1]){const horn=new THREE.Mesh(hornGeo,mat);horn.position.set(side*.18,.28,.01);headGroup.add(horn)}
  }
  if([5,8,13,18].includes(monsterIndex)){const ring=new THREE.Mesh(new THREE.TorusGeometry(.36,.055,7,18),accent);ring.userData.hideInFirstPerson=true;ring.position.y=1.57;g.add(ring)}
  if([10,11,14,19].includes(monsterIndex)){const aura=new THREE.Mesh(new THREE.SphereGeometry(.48,12,10),new THREE.MeshBasicMaterial({color:info[4],transparent:true,opacity:.13,wireframe:true}));aura.userData.hideInFirstPerson=true;aura.position.y=1.08;g.add(aura)}
 }
 g.userData.armGroups=arms;
 g.userData.parts={head:headGroup,leftArm:arms.leftArm,rightArm:arms.rightArm};
 g.userData.detached={head:false,leftArm:false,rightArm:false};g.userData.stumps={};
 g.userData.role='monster';g.userData.monsterIndex=monsterIndex;
 return g;
}
function makePlayerAvatar(){
 const g=makeLeglessCharacter(0x98633f,-1);
 const chest=new THREE.Mesh(new THREE.SphereGeometry(.205,14,10),new THREE.MeshStandardMaterial({color:0xd9c19a,roughness:1}));
 chest.position.set(0,1.02,-.235);chest.scale.set(1,.95,.42);g.add(chest);
 const collar=new THREE.Mesh(new THREE.TorusGeometry(.235,.055,8,20),new THREE.MeshStandardMaterial({color:0x3eaaa0,roughness:.8}));
 collar.name='avatarNeckCollar';collar.userData.hideInFirstPerson=true;
 collar.position.set(0,1.32,-.02);collar.rotation.x=Math.PI/2;g.add(collar);
 const wristMat=new THREE.MeshStandardMaterial({color:0x3eaaa0,roughness:.8});
 for(const side of [-1,1]){
  const wrist=new THREE.Mesh(new THREE.TorusGeometry(.155,.035,6,14),wristMat);
  wrist.position.set(side*.82,.48,-.02);g.add(wrist);
 }
 g.userData.role='player';g.userData.monsterIndex=-1;
 return g;
}
function makeMonsterAvatar(index=0){const n=Math.max(0,Math.min(19,index));return makeLeglessCharacter(MONSTERS[n][4],n)}
function applyAvatarCosmetic(avatar,id='classic'){
 const face=avatar.userData.faceGroup||avatar;
 const metal=new THREE.MeshStandardMaterial({color:0xcaa94e,metalness:.65,roughness:.3});
 if(id==='leaf_crown'){
  for(let i=0;i<7;i++){const leaf=new THREE.Mesh(new THREE.ConeGeometry(.075,.25,5),new THREE.MeshStandardMaterial({color:i%2?0x4f8e3d:0x77ae45,roughness:1}));leaf.position.set(Math.sin(i/7*Math.PI*2)*.22,.31,Math.cos(i/7*Math.PI*2)*.16);leaf.rotation.z=Math.sin(i/7*Math.PI*2)*.5;face.add(leaf)}
 }else if(id==='bone_necklace'){
  const necklace=new THREE.Mesh(new THREE.TorusGeometry(.29,.045,7,20),new THREE.MeshStandardMaterial({color:0xe5d9bb,roughness:1}));necklace.name='avatarBoneNecklace';necklace.userData.hideInFirstPerson=true;necklace.position.y=1.28;necklace.rotation.x=Math.PI/2;avatar.add(necklace);
  for(let i=0;i<5;i++){const tooth=new THREE.Mesh(new THREE.ConeGeometry(.045,.15,5),new THREE.MeshStandardMaterial({color:0xe5d9bb}));tooth.userData.hideInFirstPerson=true;const a=i/5*Math.PI*2;tooth.position.set(Math.cos(a)*.29,1.20,Math.sin(a)*.25);avatar.add(tooth)}
 }else if(id==='crystal_pack'){
  const pack=new THREE.Mesh(new THREE.BoxGeometry(.48,.58,.22),new THREE.MeshStandardMaterial({color:0x547bba,metalness:.3,roughness:.5}));pack.position.set(0,1.02,.32);avatar.add(pack);
  for(let i=0;i<3;i++){const crystal=new THREE.Mesh(new THREE.OctahedronGeometry(.13),new THREE.MeshStandardMaterial({color:0x9bdcff,metalness:.4,roughness:.2}));crystal.position.set((i-1)*.14,1.15,.45);avatar.add(crystal)}
 }else if(id==='ember_mask'){
  const mask=new THREE.Mesh(new THREE.SphereGeometry(.22,12,8),new THREE.MeshStandardMaterial({color:0x8c3328,roughness:.6,metalness:.2}));mask.position.set(0,-.04,-.23);mask.scale.set(1,.5,.5);face.add(mask);
  for(const side of [-1,1]){const eye=new THREE.Mesh(new THREE.SphereGeometry(.045,8,6),new THREE.MeshBasicMaterial({color:0xff8a32}));eye.position.set(side*.105,.06,-.34);face.add(eye)}
 }else if(id==='ghost_aura'){
  const aura=new THREE.Mesh(new THREE.SphereGeometry(.62,14,12),new THREE.MeshBasicMaterial({color:0x9bd8ff,transparent:true,opacity:.15,wireframe:true}));aura.userData.hideInFirstPerson=true;aura.position.y=1.05;avatar.add(aura);
 }else if(id==='royal_crown'){
  const band=new THREE.Mesh(new THREE.TorusGeometry(.28,.055,8,24),metal);band.position.y=.25;face.add(band);
  for(let i=0;i<5;i++){const spike=new THREE.Mesh(new THREE.ConeGeometry(.055,.21,5),metal);const a=i/5*Math.PI*2;spike.position.set(Math.sin(a)*.24,.39,Math.cos(a)*.2);face.add(spike)}
 }
}
function createAvatarFor(p){
 const avatar=p?.role==='monster'?makeMonsterAvatar(p.selectedMonster||0):makePlayerAvatar();
 avatar.userData.role=p?.role||'player';
 avatar.userData.cosmeticId=p?.equippedCosmetic||'classic';
 applyAvatarCosmetic(avatar,avatar.userData.cosmeticId);
 return avatar;
}
const looseParts=[],bloodParticles=[],bloodMarks=[];
const heldDetachedParts=[null,null];
function bloodOrigin(g,name){
 const local=name==='head'?new THREE.Vector3(0,1.4,-.02):
  name==='leftArm'?new THREE.Vector3(-.5,.88,0):
  name==='rightArm'?new THREE.Vector3(.5,.88,0):new THREE.Vector3(0,1,.0);
 return g.localToWorld(local);
}
function makeBloodDecalTexture(){
 const canvas=document.createElement('canvas');canvas.width=canvas.height=128;
 const ctx=canvas.getContext('2d');
 const gradient=ctx.createRadialGradient(64,64,2,64,64,58);
 gradient.addColorStop(0,'rgba(64,3,12,.94)');
 gradient.addColorStop(.32,'rgba(101,6,18,.82)');
 gradient.addColorStop(.72,'rgba(81,5,15,.42)');
 gradient.addColorStop(1,'rgba(48,3,10,0)');
 ctx.fillStyle=gradient;ctx.fillRect(0,0,128,128);
 for(let i=0;i<22;i++){
  const angle=Math.random()*Math.PI*2,dist=13+Math.random()*43;
  const x=64+Math.cos(angle)*dist,y=64+Math.sin(angle)*dist;
  const r=1.5+Math.random()*5.2;
  ctx.beginPath();ctx.ellipse(x,y,r*.72,r*(.65+Math.random()*.65),angle,0,Math.PI*2);
  ctx.fillStyle='rgba(73,4,13,'+(0.35+Math.random()*.48).toFixed(2)+')';ctx.fill();
 }
 for(let i=0;i<9;i++){
  const angle=Math.random()*Math.PI*2,dist=35+Math.random()*26;
  const x=64+Math.cos(angle)*dist,y=64+Math.sin(angle)*dist,r=1+Math.random()*2.2;
  ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fillStyle='rgba(91,5,16,.72)';ctx.fill();
 }
 const texture=new THREE.CanvasTexture(canvas);texture.needsUpdate=true;return texture;
}
function addBloodMark(position,radius=.32,normal=new THREE.Vector3(0,1,0),life=goreConfig.life+6){
 if(!goreConfig.mark||!scene)return;
 const texture=makeBloodDecalTexture();
 const material=new THREE.MeshBasicMaterial({map:texture,transparent:true,opacity:.76,depthWrite:false,side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:-2});
 const object=new THREE.Mesh(new THREE.PlaneGeometry(1,1),material);
 const n=normal.clone().normalize();
 object.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),n);
 object.position.copy(position).addScaledVector(n,.014);
 object.scale.set(radius*2,radius*2,1);object.renderOrder=2;scene.add(object);
 bloodMarks.push({object,life,maxLife:life,baseOpacity:.76});
 const max=goreConfig.maxMarks||0;
 while(bloodMarks.length>max){
  const old=bloodMarks.shift();scene.remove(old.object);old.object.geometry.dispose();old.object.material.map?.dispose();old.object.material.dispose();
 }
}
function disposeBloodParticle(p){
 scene.remove(p.object);p.object.geometry.dispose();p.object.material.dispose();
}
function spawnBloodBurst(g,name='body'){
 if(!g||!goreConfig.particles)return;
 const origin=bloodOrigin(g,name);
 const floorY=g.position.y<-.5?UNDERGROUND_FLOOR+.035:.035;
 for(let i=0;i<goreConfig.particles;i++){
  const radius=.014+Math.random()*.024;
  const colors=[0x780b18,0x9b1422,0x510710,0x39060d];
  const geometry=new THREE.SphereGeometry(1,8,6);
  const material=new THREE.MeshStandardMaterial({color:colors[i%colors.length],roughness:.48,metalness:.02,transparent:true,opacity:.92});
  const mesh=new THREE.Mesh(geometry,material);
  mesh.position.copy(origin);
  const direction=new THREE.Vector3((Math.random()-.5)*1.75,Math.random()*.95-.28,(Math.random()-.5)*1.75);
  if(name==='head')direction.y+=.25;
  direction.normalize();
  const velocity=direction.multiplyScalar(1.35+Math.random()*2.9);
  velocity.y+=.35+Math.random()*.65;
  mesh.scale.set(radius*.72,radius*.72,radius*(1.4+Math.random()*1.7));
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),velocity.clone().normalize());
  mesh.castShadow=false;scene.add(mesh);
  bloodParticles.push({object:mesh,velocity,life:goreConfig.life*(.48+Math.random()*.55),maxLife:goreConfig.life,floorY,bounces:0,radius});
 }
 while(bloodParticles.length>220)disposeBloodParticle(bloodParticles.shift());
 if(goreConfig.mark){
  addBloodMark(new THREE.Vector3(g.position.x+(Math.random()-.5)*.24,floorY,g.position.z+(Math.random()-.5)*.24),.32+Math.random()*.3,new THREE.Vector3(0,1,0),goreConfig.life+8);
 }
}

function addImpactSocket(g,name){
 if(!g.userData.stumps)g.userData.stumps={};
 if(g.userData.stumps[name])return;
 const stump=new THREE.Mesh(new THREE.SphereGeometry(name==='head'?.12:.105,9,7),new THREE.MeshStandardMaterial({color:0x541019,roughness:1}));
 if(g.userData.firstPerson&&name==='head')stump.visible=false;
 stump.position.copy(name==='head'?new THREE.Vector3(0,1.37,-.01):name==='leftArm'?new THREE.Vector3(-.49,.88,-.02):new THREE.Vector3(.49,.88,-.02));
 stump.scale.set(name==='head'?.9:1,.72,.72);g.add(stump);g.userData.stumps[name]=stump;
}
function removeImpactSocket(g,name){
 const stump=g.userData.stumps?.[name];if(stump){g.remove(stump);stump.geometry.dispose();stump.material.dispose();delete g.userData.stumps[name]}
}
function removeLoosePart(ownerId,name){
 for(let i=looseParts.length-1;i>=0;i--){
  const item=looseParts[i];
  if(item.ownerId===ownerId&&item.partName===name){
   if(item.object.parent)item.object.parent.remove(item.object);
   looseParts.splice(i,1);
  }
 }
}
function detachAvatarPart(g,name,ownerId){
 const part=g?.userData.parts?.[name];
 if(!part||!part.parent||g.userData.detached?.[name])return;
 part.updateWorldMatrix(true,true);
 const position=part.getWorldPosition(new THREE.Vector3()),quaternion=part.getWorldQuaternion(new THREE.Quaternion());
 const clone=part.clone(true);part.parent.remove(part);
 clone.position.copy(position);clone.quaternion.copy(quaternion);clone.scale.setScalar(1);
 clone.traverse(object=>{if(object.isMesh){object.castShadow=true;object.receiveShadow=true}});
 // Detached pieces now have their own impulse, spin, bounce and resting physics.
 if(ownerId===selfId&&name==='head')clone.visible=false;
 scene.add(clone);
 const bounds=new THREE.Box3().setFromObject(clone);
 const floorY=g.position.y<-.5?UNDERGROUND_FLOOR+.035:.035;
 const floorOffset=Math.max(.12,position.y-bounds.min.y);
 const velocity=new THREE.Vector3((Math.random()-.5)*2.8,2.4+Math.random()*2.1,(Math.random()-.5)*2.8);
 looseParts.push({object:clone,ownerId,partName:name,velocity,angularVelocity:new THREE.Vector3((Math.random()-.5)*8,(Math.random()-.5)*8,(Math.random()-.5)*8),floorY,floorOffset,bounces:0,landed:false,life:18});
 g.userData.detached[name]=true;addImpactSocket(g,name);spawnBloodBurst(g,name);
}

function restoreAvatarPart(g,name,ownerId){
 const part=g?.userData.parts?.[name];
 if(part&&!part.parent){g.add(part);g.userData.detached[name]=false}
 removeImpactSocket(g,name);removeLoosePart(ownerId,name);
}
function syncAvatarCombat(g,p,ownerId){
 if(!g||!p)return;
 if(g.userData.wasAlive===false&&p.alive!==false)return false;
 // Keep the fallen body visible as a simple VR ragdoll instead of making it vanish.
 g.visible=true;g.userData.wasAlive=p.alive!==false;g.rotation.z=p.alive===false?1.18:0;
 if(g.userData.lastHealth!==undefined&&Number(p.health)<g.userData.lastHealth&&p.alive!==false)spawnBloodBurst(g,'body');
 g.userData.lastHealth=Number(p.health??100);
 for(const name of ['head','leftArm','rightArm']){
  if(p.parts?.[name]===false)detachAvatarPart(g,name,ownerId);
  else if(p.parts?.[name]===true&&g.userData.detached?.[name])restoreAvatarPart(g,name,ownerId);
 }
 return true;
}
function makeRemote(p){
 const desiredRole=p.role||((mode==='sandbox')?'monster':'player');
 const desiredMonster=desiredRole==='monster'?Math.max(0,Math.min(19,Number(p.selectedMonster)||0)):-1;
 let g=remotePlayers.get(p.id);
 if(!g||g.userData.role!==desiredRole||(desiredRole==='monster'&&g.userData.monsterIndex!==desiredMonster)||g.userData.cosmeticId!==(p.equippedCosmetic||'classic')||(g.userData.wasAlive===false&&p.alive!==false)){
  if(g)scene.remove(g);
  g=createAvatarFor({...p,role:desiredRole,selectedMonster:desiredMonster});scene.add(g);remotePlayers.set(p.id,g);
 }
 if(!g.userData.targetPosition)g.position.set(p.x,p.y-1.6,p.z);
 setRemoteTargets(g,p);
 g.rotation.y=Number.isFinite(Number(p.yaw))?Number(p.yaw):0;
 if(g.userData.currentHands)updateAvatarArms(g,g.userData.currentHands,.8);
 syncAvatarCombat(g,p,p.id);
}
function getLocalPlayerState(){return room?.players?.find(p=>p.id===selfId)||null}
function setFirstPersonAvatarView(avatar){
 if(!avatar)return;
 // Never render the local head/face, face cosmetics, neck pieces or head stump in first person.
 const head=avatar.userData.parts?.head||avatar.userData.faceGroup;
 if(head)head.visible=false;
 if(avatar.userData.faceGroup)avatar.userData.faceGroup.visible=false;
 if(avatar.userData.tail)avatar.userData.tail.visible=false;
 if(avatar.userData.stumps?.head)avatar.userData.stumps.head.visible=false;
 avatar.traverse(object=>{if(object.userData?.hideInFirstPerson)object.visible=false});
 avatar.userData.firstPerson=true;
}
function updateAvatarArms(avatar,worldHands,smoothing=1){
 if(!avatar?.userData?.armGroups||!Array.isArray(worldHands))return;
 avatar.updateMatrixWorld(true);
 for(let i=0;i<2;i++){
  const world=worldHands[i];if(!world||![world.x,world.y,world.z].every(Number.isFinite))continue;
  const side=i===0?-1:1,arm=avatar.userData.armGroups[side<0?'leftArm':'rightArm'];
  if(!arm||!arm.parent)continue;
  const shoulder=new THREE.Vector3(side*.49,1.08,-.02);
  const wrist=avatar.worldToLocal(new THREE.Vector3(world.x,world.y,world.z));
  const direction=wrist.sub(shoulder),distance=THREE.MathUtils.clamp(direction.length(),.46,1.28);
  direction.normalize();
  const desired=new THREE.Quaternion().setFromUnitVectors(arm.userData.restDirection,direction);
  arm.position.copy(shoulder);arm.quaternion.slerp(desired,THREE.MathUtils.clamp(smoothing,0,1));
  arm.scale.set(1,distance/arm.userData.restLength,1);
 }
}
function setRemoteTargets(g,p){
 g.userData.targetPosition=new THREE.Vector3(Number(p.x)||0,(Number(p.y)||1.6)-1.6,Number(p.z)||0);
 g.userData.targetYaw=Number.isFinite(Number(p.yaw))?Number(p.yaw):0;
 if(Array.isArray(p.hands)&&p.hands.length===2){
  g.userData.targetHands=p.hands.map(h=>new THREE.Vector3(Number(h.x)||0,Number(h.y)||0,Number(h.z)||0));
  if(!g.userData.currentHands)g.userData.currentHands=g.userData.targetHands.map(v=>v.clone());
 }
}
function syncLocalAvatar(){
 if(!scene)return;
 const p=getLocalPlayerState();if(!p)return;
 const desiredRole=p.role||'player';
 if(!localAvatar||localAvatar.userData.role!==desiredRole||(desiredRole==='monster'&&localAvatar.userData.monsterIndex!==(p.selectedMonster||0))||localAvatar.userData.cosmeticId!==(p.equippedCosmetic||'classic')||(localAvatar.userData.wasAlive===false&&p.alive!==false)){
  if(localAvatar)scene.remove(localAvatar);
  localAvatar=createAvatarFor(p);scene.add(localAvatar);
 }
 // First-person view shows only torso and tracked arms; remote copies keep the complete avatar.
 setFirstPersonAvatarView(localAvatar);
 syncAvatarCombat(localAvatar,p,selfId);
}
function syncRoomAvatars(){
 if(!room)return;
 mode=room.mode||mode;map=room.map||map;
 if(!scene)return;
 const me=getLocalPlayerState();
 if(me&&camera&&rig){
  const current=camera.getWorldPosition(new THREE.Vector3());
  const dx=me.x-current.x,dy=me.y-current.y,dz=me.z-current.z;
  if(Math.abs(dx)+Math.abs(dy)+Math.abs(dz)<14){rig.position.x+=dx;rig.position.y+=dy;rig.position.z+=dz}
 }
 room.players.forEach(p=>{if(p.id===selfId)syncLocalAvatar();else makeRemote(p)});
 updateBoard();
}
function updateLooseParts(dt){
 for(let i=looseParts.length-1;i>=0;i--){
  const part=looseParts[i];if(part.held)continue;
  part.life-=dt;
  part.velocity.y-=7.4*dt;
  part.object.position.addScaledVector(part.velocity,dt);
  if(part.object.position.y-part.floorOffset<part.floorY){
   part.object.position.y=part.floorY+part.floorOffset;
   const impactSpeed=Math.abs(part.velocity.y);
   if(part.bounces<1&&impactSpeed>1.35){
    part.velocity.y=impactSpeed*.2;part.velocity.x*=.58;part.velocity.z*=.58;part.bounces++;
   }else{
    part.velocity.x*=Math.exp(-5.4*dt);part.velocity.z*=Math.exp(-5.4*dt);part.velocity.y=0;
    part.angularVelocity.multiplyScalar(Math.exp(-4.2*dt));
    if(!part.landed){
     if(goreConfig.mark)addBloodMark(new THREE.Vector3(part.object.position.x,part.floorY,part.object.position.z),.22+Math.random()*.13,new THREE.Vector3(0,1,0),goreConfig.life+4);
     part.landed=true;
    }
   }
  }
  part.object.rotation.x+=part.angularVelocity.x*dt;
  part.object.rotation.y+=part.angularVelocity.y*dt;
  part.object.rotation.z+=part.angularVelocity.z*dt;
  part.angularVelocity.multiplyScalar(Math.exp(-.16*dt));
  if(part.life<=0){scene.remove(part.object);looseParts.splice(i,1)}
 }
 for(let i=bloodParticles.length-1;i>=0;i--){
  const p=bloodParticles[i];p.life-=dt;
  p.velocity.y-=7.8*dt;p.velocity.x*=Math.exp(-.12*dt);p.velocity.z*=Math.exp(-.12*dt);
  p.object.position.addScaledVector(p.velocity,dt);
  if(p.object.position.y<=p.floorY+.012){
   p.object.position.y=p.floorY+.012;
   if(p.bounces<1&&p.velocity.y< -1.6){
    p.velocity.y=Math.abs(p.velocity.y)*.16;p.velocity.x*=.42;p.velocity.z*=.42;p.bounces++;
   }else{
    if(goreConfig.mark&&Math.random()<.48)addBloodMark(new THREE.Vector3(p.object.position.x,p.floorY,p.object.position.z),.055+Math.random()*.06,new THREE.Vector3(0,1,0),goreConfig.life+2);
    p.velocity.set(0,0,0);p.life=Math.min(p.life,.42);
   }
  }
  p.object.material.opacity=Math.max(0,p.life/p.maxLife)*.92;
  if(p.life<=0){disposeBloodParticle(p);bloodParticles.splice(i,1)}
 }
 for(let i=bloodMarks.length-1;i>=0;i--){
  const mark=bloodMarks[i];mark.life-=dt;
  mark.object.material.opacity=mark.baseOpacity*Math.max(0,mark.life/mark.maxLife);
  if(mark.life<=0){
   scene.remove(mark.object);mark.object.geometry.dispose();mark.object.material.map?.dispose();mark.object.material.dispose();bloodMarks.splice(i,1);
  }
 }
}

function setStatusFromRoom(){if(room)status('VR connected · Room '+room.code+' · '+room.players.length+'/12 players')}
function connectRoom(){
 return new Promise((resolve,reject)=>{
  let settled=false;
  let joined=false;
  let timeout=null;
  const showNetworkError=message=>{
   status(message);
   if(scene){computerStatusMessage=String(message).slice(0,72);updateComputerScreen();}
  };
  const failBeforeJoin=message=>{
   if(!settled){settled=true;if(timeout)clearTimeout(timeout);reject(new Error(message));}
   showNetworkError(message);
  };
  const scheme=location.protocol==='https:'?'wss':'ws';
  ws=new WebSocket(scheme+'://'+location.host);
  let playerName='Player';try{playerName=localStorage.getItem('lucidPrimalPlayerName')||'Player'}catch{}
  timeout=setTimeout(()=>{
   if(!joined){
    try{ws.close()}catch{}
    failBeforeJoin('Multiplayer timed out. The VR world is still available.');
   }
  },10000);
  ws.onopen=()=>ws.send(JSON.stringify({type:'create',name:playerName,profile}));
  ws.onmessage=e=>{let m;try{m=JSON.parse(e.data)}catch{return}
   if(m.type==='error'){
    failBeforeJoin(m.message||'Multiplayer server rejected the connection.');
    return;
   }
   if(m.type==='joined'){
    joined=true;settled=true;if(timeout)clearTimeout(timeout);
    selfId=m.selfId;room=m.room;mode=room.mode||mode;map=room.map||map;
    if(m.profile){profile={...profile,...m.profile};saveProfile();renderRoster()}
    computerTypingBuffer='';computerStatusMessage='CONNECTED TO '+room.code;
    status('Room '+room.code+' ready · '+room.players.length+'/12');
    if(scene){syncRoomAvatars();updateComputerScreen()}
    resolve();return;
   }
   if(m.type==='room'){room=m.room;setStatusFromRoom();syncRoomAvatars();return}
   if(m.type==='positions'){m.players.forEach(p=>{if(p.id!==selfId)makeRemote(p)})}
   if(m.type==='adminGranted'){adminState.unlocked=true;adminState.pending=false;adminState.message='Access granted.';computerPage='admin';updateComputerScreen();status('ADMIN ACCESS GRANTED');}
   if(m.type==='adminDenied'){adminState.unlocked=false;resetAdminEntry(m.message||'Incorrect keys. Try again.');status('Admin access denied.');}
   if(m.type==='adminLocked'){adminState.unlocked=false;resetAdminEntry('Admin session locked.');}
   if(m.type==='announcement'){status('SERVER: '+String(m.text||''));}
  };
  ws.onerror=()=>failBeforeJoin('Multiplayer connection failed. The VR world is still available.');
  ws.onclose=()=>{
   if(!joined)failBeforeJoin('Multiplayer disconnected before joining. The VR world is still available.');
   else if(scene)showNetworkError('Multiplayer disconnected.');
  };
 });
}
function send(type,data={}){if(ws?.readyState===WebSocket.OPEN)ws.send(JSON.stringify({type,...data}))}
function updateBoard(){updateComputerScreen();}
function makeTrackedHandModel(side=1){
 const hand=new THREE.Group();
 const fur=new THREE.MeshStandardMaterial({color:0x98633f,roughness:.9});
 const palm=new THREE.Mesh(new THREE.SphereGeometry(.105,12,10),fur);palm.scale.set(1,.82,.48);hand.add(palm);
 const fingers=[];
 for(let finger=0;finger<3;finger++){
  const group=new THREE.Group();
  group.position.set((finger-1)*.061,-.018,-.04);
  const knuckle=new THREE.Mesh(new THREE.SphereGeometry(.024,9,7),fur);
  knuckle.position.set(0,0,.006);group.add(knuckle);
  // One continuous capsule per finger, overlapping the palm and pointing straight forward.
  const fingerMesh=new THREE.Mesh(new THREE.CapsuleGeometry(.021,.09,5,8),fur);
  fingerMesh.rotation.x=-Math.PI/2;fingerMesh.position.z=-.066;group.add(fingerMesh);
  hand.add(group);fingers.push(group);
 }
 const thumb=new THREE.Group();thumb.position.set(side*.085,-.012,-.025);
 const thumbKnuckle=new THREE.Mesh(new THREE.SphereGeometry(.026,9,7),fur);
 thumbKnuckle.position.set(0,0,.006);thumb.add(thumbKnuckle);
 const thumbMesh=new THREE.Mesh(new THREE.CapsuleGeometry(.023,.085,5,8),fur);
 thumbMesh.rotation.set(-Math.PI/2,side*.48,0);thumbMesh.position.set(side*.022,0,-.055);
 thumb.add(thumbMesh);hand.add(thumb);
 hand.userData.fingers=fingers;hand.userData.thumb=thumb;return hand;
}
function setupControllers(){
 for(let i=0;i<2;i++){
  const c=renderer.xr.getController(i);c.userData.index=i;rig.add(c);
  const handModel=makeTrackedHandModel(i===0?-1:1);c.add(handModel);c.userData.handModel=handModel;hands.push(c);
 }
}
function updateTrackedHandGestures(){
 const session=renderer.xr.getSession();if(!session)return;
 hands.forEach((controller,i)=>{
  const button=session.inputSources[i]?.gamepad?.buttons?.[1];
  const grip=THREE.MathUtils.clamp(Number(button?.value)||(button?.pressed?1:0),0,1);
  // Keep the fingers straight and attached to the palm; grip does not twist them loose.
  controller.userData.handModel?.userData.fingers?.forEach(finger=>finger.rotation.set(0,0,0));
  const thumb=controller.userData.handModel?.userData.thumb;
  if(thumb)thumb.rotation.set(0,0,0);
 });
}
function controllerWorldPosition(controller){
 const p=new THREE.Vector3();controller.getWorldPosition(p);return p;
}
function beMonsterRound(){return ['hide_seek','hunt','bounty','lights_out'].includes(room?.mode||mode)}
function findSurvivorNear(handPos,kind='body'){
 let best=null,bestDistance=Infinity;
 for(const p of room?.players||[]){
  if(p.id===selfId||p.role!=='survivor'||p.alive===false)continue;
  const g=remotePlayers.get(p.id);if(!g||!g.visible)continue;
  const candidates=kind==='parts'?['head','leftArm','rightArm'].map(name=>({name,object:g.userData.parts?.[name]})):
   [{name:'body',object:null}];
  for(const candidate of candidates){
   let point;
   if(candidate.object?.parent)point=candidate.object.getWorldPosition(new THREE.Vector3());
   else if(kind==='body')point=g.localToWorld(new THREE.Vector3(0,.95,0));
   else continue;
   const distance=point.distanceTo(handPos);
   if(distance<bestDistance){bestDistance=distance;best={player:p,part:candidate.name,distance}}
  }
 }
 return best;
}
function missingPartsFor(player){
 return ['head','leftArm','rightArm'].filter(name=>player?.parts?.[name]===false);
}
function partSocketWorld(name){
 const local=name==='head'?new THREE.Vector3(0,1.55,-.03):
  name==='leftArm'?new THREE.Vector3(-.49,.88,-.02):new THREE.Vector3(.49,.88,-.02);
 return localAvatar.localToWorld(local);
}
function pickupDetachedPart(controller,position,player){
 const missing=missingPartsFor(player);
 let best=null,bestDist=.9;
 for(const partName of missing){
  for(const item of looseParts){
   if(item.ownerId!==selfId||item.partName!==partName||item.held)continue;
   const d=item.object.getWorldPosition(new THREE.Vector3()).distanceTo(position);
   if(d<bestDist){best=item;bestDist=d}
  }
 }
 if(!best)return null;
 best.held=true;
 const worldPos=best.object.getWorldPosition(new THREE.Vector3()),worldQuat=best.object.getWorldQuaternion(new THREE.Quaternion());
 scene.remove(best.object);controller.add(best.object);best.object.position.set(0,-.08,-.28);best.object.quaternion.identity();
 best.worldQuaternion=worldQuat;best.lastWorldPosition=worldPos;
 return best;
}
function releaseDetachedPart(controller,index,position,delta){
 const item=heldDetachedParts[index];if(!item)return;
 controller.remove(item.object);scene.add(item.object);item.object.position.copy(position);item.held=false;
 const socket=partSocketWorld(item.partName);
 if(socket.distanceTo(position)<.82){
  send('reattach',{part:item.partName});pulseController(index,.45,110);
  scene.remove(item.object);
  const at=looseParts.indexOf(item);if(at>=0)looseParts.splice(at,1);
 }else{
  item.velocity.copy(delta).multiplyScalar(3.2);item.velocity.y+=.8;item.life=Math.max(item.life,8);
 }
 heldDetachedParts[index]=null;
}
function pulseController(index,intensity=.55,duration=90){
 try{
  const actuator=renderer.xr.getSession()?.inputSources?.[index]?.gamepad?.hapticActuators?.[0];
  const result=actuator?.pulse?.(intensity,duration);
  if(result&&typeof result.catch==='function')result.catch(()=>{});
 }catch{}
}
function handleCombatInput(dt){
 const session=renderer.xr.getSession(),me=getLocalPlayerState();
 if(!session)return;
 if(!combatHandInitialized){hands.forEach((c,i)=>handCombatLast[i].copy(controllerWorldPosition(c)));combatHandInitialized=true;return}
 hands.forEach((controller,i)=>{
  const source=session.inputSources[i],buttons=source?.gamepad?.buttons||[];
  const position=controllerWorldPosition(controller),delta=position.clone().sub(handCombatLast[i]);
  const speed=delta.length()/Math.max(dt,.001),gripping=!!buttons[1]?.pressed;
  if(beMonsterRound()&&me?.role==='monster'&&me.alive!==false){
   if(gripping&&!gripWasDown[i]){
    const target=findSurvivorNear(position,'parts');
    grabStarts[i]=target&&target.distance<.72?{targetId:target.player.id,part:target.part,start:position.clone()}:null;
   }
   if(!gripping&&gripWasDown[i]){
    const grab=grabStarts[i];
    if(grab&&position.distanceTo(grab.start)>.58){
     const partName=grab.part==='head'?'head':grab.part==='leftArm'?'left_arm':'right_arm';
     send('attack',{targetId:grab.targetId,action:'rip_'+partName});pulseController(i,.9,140);
    }
    grabStarts[i]=null;
   }
   if(!gripping&&speed>1.8&&Date.now()-lastPunchAt[i]>520){
    const target=findSurvivorNear(position,'body');
    if(target&&target.distance<1.28){send('attack',{targetId:target.player.id,action:'punch'});pulseController(i,.62,75);lastPunchAt[i]=Date.now()}
   }
  }else if(beMonsterRound()&&me?.role==='survivor'&&me.alive!==false){
   if(gripping&&!gripWasDown[i])heldDetachedParts[i]=pickupDetachedPart(controller,position,me);
   if(!gripping&&gripWasDown[i]&&heldDetachedParts[i])releaseDetachedPart(controller,i,position,delta);
  }else if(!gripping){grabStarts[i]=null;heldDetachedParts[i]=null}
  gripWasDown[i]=gripping;handCombatLast[i].copy(position);
 });
}
function cacheMovementSurfaces(){
 movementSurfaces.length=0;
 for(const object of colliders){
  object.updateWorldMatrix(true,false);
  const bounds=new THREE.Box3().setFromObject(object);
  if(!bounds.isEmpty())movementSurfaces.push({object,bounds});
 }
}
function findMovementContact(handPosition){
 let best=null,bestDistance=Infinity;
 for(const surface of movementSurfaces){
  const bounds=surface.bounds;bounds.clampPoint(handPosition,contactPoint);
  const offset=handPosition.clone().sub(contactPoint);
  let distance=offset.length(),normal;
  if(distance>.0005)normal=offset.multiplyScalar(1/distance);
  else{
   const gaps=[
    {d:Math.abs(handPosition.x-bounds.min.x),n:new THREE.Vector3(-1,0,0)},
    {d:Math.abs(bounds.max.x-handPosition.x),n:new THREE.Vector3(1,0,0)},
    {d:Math.abs(handPosition.y-bounds.min.y),n:new THREE.Vector3(0,-1,0)},
    {d:Math.abs(bounds.max.y-handPosition.y),n:new THREE.Vector3(0,1,0)},
    {d:Math.abs(handPosition.z-bounds.min.z),n:new THREE.Vector3(0,0,-1)},
    {d:Math.abs(bounds.max.z-handPosition.z),n:new THREE.Vector3(0,0,1)}
   ].sort((a,b)=>a.d-b.d);
   normal=gaps[0].n;distance=0;
   if(surface.object.userData.movementSurface)normal.set(0,1,0);
  }
  if(distance<=HAND_CONTACT_RADIUS&&distance<bestDistance){bestDistance=distance;best={surface,normal,distance}}
 }
 return best;
}
function handPushAndPhysics(dt){
 const xrFrame=renderer.xr.getFrame(),session=renderer.xr.getSession();if(!xrFrame||!session)return;
 if(!handInitialized){
  hands.forEach((controller,i)=>handLast[i].copy(controllerWorldPosition(controller).sub(rig.position)));
  handInitialized=true;return;
 }
 for(let i=0;i<hands.length;i++){
  const worldPosition=controllerWorldPosition(hands[i]);
  const localPosition=handLocalScratch[i].copy(worldPosition).sub(rig.position);
  const delta=localPosition.clone().sub(handLast[i]);
  const contact=findMovementContact(worldPosition);
  if(contact&&delta.lengthSq()>.000025){
   if(!contact.surface.object.userData.movementSurface&&delta.lengthSq()>.002)tutorialSawWallPush=true;
   const normalSpeed=delta.dot(contact.normal),allowedDelta=delta.clone();
   // Only the component moving away from a surface is removed; planted-hand strokes push smoothly.
   if(normalSpeed>0)allowedDelta.addScaledVector(contact.normal,-normalSpeed);
   const reach=1-(contact.distance/HAND_CONTACT_RADIUS)*.28;
   velocity.addScaledVector(allowedDelta,-HAND_PUSH_GAIN*THREE.MathUtils.clamp(reach,.58,1));
  }
  handLast[i].copy(localPosition);
 }
 const horizontalSpeed=Math.hypot(velocity.x,velocity.z),maxSpeed=grounded?MAX_GROUND_SPEED:MAX_AIR_SPEED;
 if(horizontalSpeed>maxSpeed){const scale=maxSpeed/horizontalSpeed;velocity.x*=scale;velocity.z*=scale}
 velocity.y=THREE.MathUtils.clamp(velocity.y,-12,8.8);
 const drag=Math.exp(-(grounded?4.8:.34)*dt);velocity.x*=drag;velocity.z*=drag;
 velocity.y-=9.81*dt;
 const previousX=rig.position.x;
 rig.position.addScaledVector(velocity,dt);
 const insideShaft=Math.abs(rig.position.x-HATCH.x)<HATCH.halfWidth&&Math.abs(rig.position.z-HATCH.z)<HATCH.halfDepth;
 const belowGround=rig.position.y<-.35;
 const undergroundTraversal=belowGround||(hatchOpen&&insideShaft);
 if(!undergroundTraversal){
  if(rig.position.x<-19.5){rig.position.x=-19.5;velocity.x=Math.max(0,velocity.x)}
  if(rig.position.x>19.5){rig.position.x=19.5;velocity.x=Math.min(0,velocity.x)}
  if(rig.position.z<-19.5){rig.position.z=-19.5;velocity.z=Math.max(0,velocity.z)}
  if(rig.position.z>19.5){rig.position.z=19.5;velocity.z=Math.min(0,velocity.z)}
 }
 // Closed airlocks block passage; opening a door makes the corridor traversable.
 industrialDoors.forEach(door=>{
  if(Math.abs(door.angle)>.82||Math.abs(rig.position.z-door.z)>1.42)return;
  if((previousX-door.x)*(rig.position.x-door.x)<=0&&Math.abs(previousX-door.x)>.001){
   rig.position.x=previousX>door.x?door.x+.46:door.x-.46;velocity.x=0;
  }
 });
 if(undergroundTraversal){
  if(belowGround&&rig.position.y>-.48&&!(hatchOpen&&insideShaft)){rig.position.y=-.48;velocity.y=Math.min(0,velocity.y)}
  if(rig.position.y<=UNDERGROUND_FLOOR){rig.position.y=UNDERGROUND_FLOOR;if(velocity.y<0)velocity.y=0;grounded=true;const drag=Math.exp(-2.2*dt);velocity.x*=drag;velocity.z*=drag}
  else grounded=false;
  // Covers every facility wing and the new cave chamber, but keeps players inside the geometry.
  rig.position.x=THREE.MathUtils.clamp(rig.position.x,-64.5,131.4);
  rig.position.z=THREE.MathUtils.clamp(rig.position.z,-68.5,58.5);
 }else if(rig.position.y<=0){
  rig.position.y=0;if(velocity.y<0)velocity.y=0;grounded=true;
  const groundDrag=Math.exp(-2.2*dt);velocity.x*=groundDrag;velocity.z*=groundDrag;
 }else grounded=false;
 if(rig.position.y>5.2){rig.position.y=5.2;velocity.y=Math.min(0,velocity.y)}
}
function startRenderLoop(){
 renderer.setAnimationLoop((time,frame)=>{
  const dt=Math.min(clock.getDelta(),.04);if(renderer.xr.isPresenting)awardPlayXP(dt);
  if(renderer.xr.isPresenting){handleBoardInput();handleCombatInput(dt);handPushAndPhysics(dt);updateLooseParts(dt);updateTutorial(dt)}
  updateHatchAndDoors(dt);
  moveAccumulator+=dt;
  if(moveAccumulator>.08&&renderer.xr.isPresenting){
   moveAccumulator=0;
   const p=camera.getWorldPosition(new THREE.Vector3()),forward=camera.getWorldDirection(new THREE.Vector3());
   const networkHands=hands.map(controller=>{const h=controllerWorldPosition(controller);return{x:h.x,y:h.y,z:h.z}});
   send('move',{x:p.x,y:p.y,z:p.z,yaw:Math.atan2(-forward.x,-forward.z),hands:networkHands});
  }
  if(localAvatar&&renderer.xr.isPresenting){
   setFirstPersonAvatarView(localAvatar);
   const head=camera.getWorldPosition(new THREE.Vector3());
   localAvatar.position.set(head.x,head.y-1.55,head.z);
   const forward=camera.getWorldDirection(new THREE.Vector3());
   localAvatar.rotation.y=Math.atan2(-forward.x,-forward.z);
   localAvatar.updateMatrixWorld(true);
   updateAvatarArms(localAvatar,hands.map(controller=>controllerWorldPosition(controller)),.92);
   updateTrackedHandGestures();
  }
  const remoteAlpha=1-Math.exp(-17*dt);
  for(const g of remotePlayers.values()){
   if(g.userData.targetPosition){
    g.position.lerp(g.userData.targetPosition,remoteAlpha);
    const targetYaw=Number(g.userData.targetYaw)||0;
    g.rotation.y+=Math.atan2(Math.sin(targetYaw-g.rotation.y),Math.cos(targetYaw-g.rotation.y))*remoteAlpha;
   }
   if(g.userData.targetHands&&g.userData.currentHands){
    for(let i=0;i<2;i++)g.userData.currentHands[i].lerp(g.userData.targetHands[i],remoteAlpha);
    updateAvatarArms(g,g.userData.currentHands,.45);
   }
  }
  renderer.render(scene,camera);
 });
}
async function startVR(){
 if(!navigator.xr){status('WebXR is unavailable. Open this site in Meta Quest Browser over HTTPS.');return}
 $('enter').disabled=true;status('Requesting Quest VR session…');
 let session=null;
 try{
  // IMPORTANT: requestSession must happen immediately during the click gesture.
  // Do not await support checks or multiplayer/network operations before this call.
  session=await navigator.xr.requestSession('immersive-vr',{optionalFeatures:['local-floor','bounded-floor','hand-tracking']});
  // Build and present the first VR frame immediately. Never wait for multiplayer
  // before attaching the WebXR session or the headset can sit in a black screen.
  status('Building the VR world…');
  scene=new THREE.Scene();world=new THREE.Group();scene.add(world);
  camera=new THREE.PerspectiveCamera(70,innerWidth/innerHeight,.05,120);
  rig=new THREE.Group();scene.add(rig);rig.add(camera);
  renderer=new THREE.WebGLRenderer({antialias:true,alpha:false,powerPreference:'high-performance'});
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));renderer.setSize(innerWidth,innerHeight);
  renderer.xr.enabled=true;
  renderer.xr.setReferenceSpaceType('local-floor');
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  // New players begin with an interactive movement tutorial outside the mansion.
  let completedTutorial=false;try{completedTutorial=localStorage.getItem('lucidPrimalTutorialComplete')==='1'}catch{}
  tutorialActive=!completedTutorial;tutorialStep=0;tutorialTime=0;tutorialStageTime=0;tutorialSawWallPush=false;
  mansionSequenceActive=false;mansionSequenceTime=0;lobbyReady=completedTutorial;adminState.keys=['','',''];adminState.keyIndex=0;adminState.unlocked=false;adminState.pending=false;adminState.message='';
  mouseHeldBy=-1;mouseGripWasDown[0]=false;mouseGripWasDown[1]=false;computerTypingBuffer='';computerStatusMessage='';
  makeArena();cacheMovementSurfaces();
  localAvatar=createAvatarFor(getLocalPlayerState()||{role:'player'});
  scene.add(localAvatar);syncRoomAvatars();setupControllers();
  camera.position.set(0,0,0);rig.position.set(0,0,tutorialActive?16.5:-2.0);velocity.set(0,0,0);handInitialized=false;combatHandInitialized=false;
  tutorialStartPosition.copy(rig.position);
  if(tutorialActive)setTutorialStep(0);else if(tutorialHud)tutorialHud.visible=false;
  if(!tutorialActive){lobbyReady=true;if(lobbyGroup)lobbyGroup.visible=true;}
  status('Starting immersive VR…');
  await renderer.xr.setSession(session);
  // Only replace the launcher after the scene has been built and the XR session has started.
  document.body.innerHTML='';
  document.body.style.cssText='margin:0;overflow:hidden;background:#000';
  document.body.appendChild(renderer.domElement);
  session.addEventListener('end',()=>location.reload());
  startRenderLoop();
  // Multiplayer is deliberately non-blocking: a slow room handshake must not
  // stop the local VR world from appearing.
  connectRoom().catch(error=>{
   computerStatusMessage=('NETWORK ERROR: '+(error?.message||String(error))).slice(0,72);
   if(computerRig)updateComputerScreen();
  });
 }catch(e){
  try{if(session&&session.active)await session.end()}catch{}
  status('VR startup failed: '+(e?.message||String(e))+' — press ENTER VR WORLD to retry.');
  $('enter').disabled=false;
  try{if(ws&&ws.readyState===WebSocket.OPEN)ws.close()}catch{}
  try{if(renderer){renderer.setAnimationLoop(null);renderer.dispose()}}catch{}
  renderer=null;scene=null;camera=null;rig=null;world=null;localAvatar=null;
  hands.length=0;computerTargets.length=0;computerDynamicTargets.length=0;boardTargets.length=0;computerRig=null;computerMouse=null;computerCursor=null;mouseHeldBy=-1;
  handInitialized=false;combatHandInitialized=false;tutorialHud=null;lobbyGroup=null;mansionLights=[];mansionSequenceActive=false;lobbyReady=false;
 }
}
window.__primalStartVR=startVR;document.documentElement.dataset.primalVrHandlerReady='1';
if(!navigator.xr)status('No WebXR detected. Open in the Meta Quest Browser over HTTPS.');
else navigator.xr.isSessionSupported('immersive-vr').then(ok=>status(ok?'Quest VR detected. Ready to enter.':'No immersive VR headset detected.'));
addEventListener('resize',()=>{if(camera&&renderer){camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight)}});
