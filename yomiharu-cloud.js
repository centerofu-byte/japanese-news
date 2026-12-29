import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';
import { getFirestore, collection, doc, onSnapshot, getDocs, setDoc, deleteDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
const config={
 apiKey:"AIzaSyAbePyM1fD_4nVjH0UPiutwk6CuX71e95c",
 authDomain:"yomiharu-e7692.firebaseapp.com",
 projectId:"yomiharu-e7692",
 storageBucket:"yomiharu-e7692.firebasestorage.app",
 messagingSenderId:"714279464100",
 appId:"1:714279464100:web:2f07cf38fa8507bd498a31"
};
const app=initializeApp(config),auth=getAuth(app),db=getFirestore(app);
const bridge=window.yomiBridge;
const groups=['marks','done','due','wordStudy'];
let generation=0,user=null,unsubSecondary=()=>{},unsubLearning=()=>{},baseline=new Map(),readyLearning=false;
let learningPending=new Map();
const notify=()=>bridge.refresh();
const errText=e=>e?.code==='permission-denied'||e?.code==='firestore/permission-denied'?'이 계정에는 개인 단어장 접근 권한이 없습니다.':'연결 오류가 발생했습니다. 다시 시도해 주세요.';
const state={status:'loading',signedIn:false,message:'연결 중…',selected:new Set(),pending:new Set(),login,logout,toggle,syncLearning};
window.yomiCloud=state;
function getCol(name){return collection(db,'users',user.uid,name)}
function reset(){
 unsubSecondary();unsubLearning();unsubSecondary=()=>{};unsubLearning=()=>{};
 baseline=new Map();learningPending=new Map();readyLearning=false;
 state.selected=new Set();state.pending=new Set();
}
function login(){
 if(state.status==='loading')return;
 state.message='로그인 창을 여는 중…';notify();
 const provider=new GoogleAuthProvider();
 provider.setCustomParameters({prompt:'select_account'});
 signInWithPopup(auth,provider).catch(e=>{state.message=e.code==='auth/popup-closed-by-user'?'로그인을 취소했습니다.':'로그인에 실패했습니다. 팝업 차단 여부를 확인해 주세요.';notify()});
}
async function logout(){
 try{await signOut(auth)}catch(e){state.message='로그아웃 실패. 다시 시도해 주세요.';notify()}
}
async function toggle(id){
 id=String(id);
 if(!user||state.status!=='ready'){bridge.toast('2차 단어장은 Google 로그인 후 사용할 수 있습니다.');return}
 if(state.pending.has(id)||!bridge.validWord(id))return;
 const g=generation,ref=doc(getCol('secondary'),id),remove=state.selected.has(id);
 state.pending.add(id);notify();
 try{
  if(remove){await deleteDoc(ref)}else{await setDoc(ref,{wordId:id,addedAt:serverTimestamp()})}
  if(g!==generation)return;
  state.message='저장 완료';bridge.toast(remove?'2차 단어장에서 제외했습니다.':'2차 단어장에 추가했습니다.');
 }catch(e){if(g===generation){state.message=errText(e);bridge.toast(state.message)}}
 finally{if(g===generation){state.pending.delete(id);notify()}}
}
function currentEntries(){
 const data=bridge.getLearning(),out=new Map();
 for(const group of groups)for(const [key,value] of Object.entries(data[group]||{})){
  if(!isValid(group,key,value))continue;
  out.set(group+'_'+key,{group,key,value:JSON.parse(JSON.stringify(value))});
 }
 return out;
}
function isValid(group,key,value){
 return groups.includes(group)&&typeof key==='string'&&key.length>0&&key.length<200&&/^[A-Za-z0-9_-]+$/.test(key)
 &&!['__proto__','constructor','prototype'].includes(key)
 &&(group==='marks'||group==='done'?typeof value==='boolean':group==='due'?value&&Number.isFinite(value.at)&&Number.isFinite(value.level):value&&Array.isArray(value.ids)&&Array.isArray(value.done));
}
function writeRecord(id,record){
 if(!user)return;
 const g=generation,ref=doc(getCol('learning'),id);
 const task=Symbol();
 learningPending.set(id,task);baseline.set(id,JSON.stringify(record.value));
 setDoc(ref,{...record,updatedAt:serverTimestamp()}).then(()=>{
  if(g===generation&&learningPending.get(id)===task)learningPending.delete(id);
 }).catch(e=>{
  if(g!==generation||learningPending.get(id)!==task)return;
  learningPending.delete(id);baseline.delete(id);
  state.message='학습 기록 동기화 실패 · 기기에는 저장됨';
  bridge.toast(state.message);notify();
 });
}
function syncLearning(){
 if(!user||!readyLearning)return;
 for(const [id,record] of currentEntries())if(baseline.get(id)!==JSON.stringify(record.value))writeRecord(id,record);
}
async function setupLearning(g){
 try{
  const col=getCol('learning'),snapshot=await getDocs(col);
  if(g!==generation)return;
  const device=currentEntries();
  for(const d of snapshot.docs){
   const r=d.data();
   if(!isValid(r.group,r.key,r.value)||d.id!==r.group+'_'+r.key)continue;
   baseline.set(d.id,JSON.stringify(r.value));
   bridge.applyLearning(r.group,r.key,r.value);
  }
  // Imported only records that are not already stored in the cloud.
  for(const [id,r] of device)if(!baseline.has(id))writeRecord(id,r);
  readyLearning=true;
  bridge.persistLocal();notify();
  unsubLearning=onSnapshot(col,s=>{
   if(g!==generation)return;
   let changed=false;
   for(const d of s.docs){
    const r=d.data();
    if(!isValid(r.group,r.key,r.value)||d.id!==r.group+'_'+r.key||learningPending.has(d.id))continue;
    const serialized=JSON.stringify(r.value);
    if(baseline.get(d.id)===serialized)continue;
    baseline.set(d.id,serialized);bridge.applyLearning(r.group,r.key,r.value);changed=true;
   }
   if(changed){bridge.persistLocal();notify()}
  },e=>{if(g===generation){state.message='학습 기록 동기화 연결 오류';notify()}});
 }catch(e){if(g===generation){state.message='학습 기록 동기화 실패 · 기기에는 저장됨';notify()}}
}
onAuthStateChanged(auth,u=>{
 generation++;reset();user=u;state.signedIn=!!u;
 if(!u){state.status='signedout';state.message='로그인하면 PC와 휴대폰에서 단어장을 공유합니다.';notify();return}
 const g=generation;state.status='loading';state.message='개인 단어장 불러오는 중…';notify();
 unsubSecondary=onSnapshot(getCol('secondary'),s=>{
  if(g!==generation)return;
  state.selected=new Set(s.docs.filter(d=>bridge.validWord(d.id)).map(d=>d.id));
  const first=state.status!=='ready';state.status='ready';state.message='클라우드 연결됨';notify();
  if(first)setupLearning(g);
 },e=>{
  if(g!==generation)return;
  state.status='error';state.message=errText(e);notify();
 });
},()=>{state.status='error';state.message='Google 인증 연결 오류';notify()});
