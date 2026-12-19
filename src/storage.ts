import type {AppData,Branch,Coworker,OtherShiftCoworkerAssignment} from "./types";
const KEY="shiftlog:data:v1";
const RECOVERY_KEY="shiftlog:data:recovery:v1";
const makeId=()=>crypto.randomUUID();
export function createStarterData():AppData{
 return {schemaVersion:1,settings:{userName:"",timeFormat:"24",weekStartsOn:"monday",offWeekdays:[],showSeconds:false},branches:[],records:[],coworkers:[]};
}
export function loadData():AppData{
 const raw=localStorage.getItem(KEY);
 if(raw){
  try{return validateAppData(JSON.parse(raw));}
  catch{
   const recovery=localStorage.getItem(RECOVERY_KEY);
   if(recovery){
    try{const restored=validateAppData(JSON.parse(recovery));localStorage.setItem(KEY,recovery);return restored;}
    catch{/* Keep both stored copies untouched if neither can be read. */}
   }
   throw new Error("ShiftLog could not read its saved data. The original local data has been kept; do not clear app storage. Restore from a JSON backup before continuing.");
  }
 }
 const recovery=localStorage.getItem(RECOVERY_KEY);
 if(recovery){
  try{const restored=validateAppData(JSON.parse(recovery));localStorage.setItem(KEY,recovery);return restored;}
  catch{/* No readable recovery copy. */}
 }
 return createStarterData();
}
export function saveData(data:AppData){
 const serialized=JSON.stringify(data);
 localStorage.setItem(KEY,serialized);
 try{localStorage.setItem(RECOVERY_KEY,serialized);}catch{/* The primary data copy remains saved. */}
}
export function preserveBeforeRestore(data:AppData){
 localStorage.setItem("shiftlog:data:before-restore:v1",JSON.stringify(data));
}
export function validateAppData(value:unknown):AppData{
 if(!value||typeof value!=="object")throw new Error("This is not a ShiftLog backup.");
 const v=value as Partial<AppData>;
 if(v.schemaVersion!==1||!v.settings||!Array.isArray(v.branches)||!Array.isArray(v.records))throw new Error("Unsupported backup format or version.");
 if(typeof v.settings.userName!=="string"||!["12","24"].includes(v.settings.timeFormat||"")||(v.settings.showSeconds!==undefined&&typeof v.settings.showSeconds!=="boolean"))throw new Error("Invalid backup settings.");
 for(const b of v.branches){if(!b||typeof b.id!=="string"||typeof b.name!=="string"||!Number.isFinite(b.standardHours)||!Array.isArray(b.shifts))throw new Error("Invalid branch in backup.");for(const s of b.shifts){if(!s||typeof s.id!=="string"||typeof s.name!=="string")throw new Error("Invalid shift in backup.");}}
 if(v.coworkers!==undefined&&!Array.isArray(v.coworkers))throw new Error("Invalid coworker list in local data.");
 for(const person of v.coworkers||[]){if(!person||typeof person.id!=="string"||typeof person.name!=="string")throw new Error("Invalid coworker in local data.");}
 for(const r of v.records){if(!r||typeof r.date!=="string"||!["work","off","holiday"].includes(r.type||"")||!Number.isFinite(r.extraMinutes))throw new Error("Invalid day record in backup.");if(r.coworkerIds!==undefined&&(!Array.isArray(r.coworkerIds)||!r.coworkerIds.every(id=>typeof id==="string")))throw new Error("Invalid coworker assignment in local data.");if(r.coworkerOffIds!==undefined&&(!Array.isArray(r.coworkerOffIds)||!r.coworkerOffIds.every(id=>typeof id==="string")))throw new Error("Invalid coworker off-day assignment in local data.");if(r.otherShiftCoworkerIds!==undefined&&(!Array.isArray(r.otherShiftCoworkerIds)||!r.otherShiftCoworkerIds.every(id=>typeof id==="string")))throw new Error("Invalid other-shift coworker assignment in local data.");if(r.otherShiftCoworkers!==undefined&&(!Array.isArray(r.otherShiftCoworkers)||!r.otherShiftCoworkers.every((person:OtherShiftCoworkerAssignment)=>person&&typeof person.coworkerId==="string"&&typeof person.shiftName==="string"&&(person.branchId===undefined||typeof person.branchId==="string")&&(person.shiftId===undefined||typeof person.shiftId==="string")&&(person.fullDay===undefined||typeof person.fullDay==="boolean"))))throw new Error("Invalid other-shift team entry in local data.");if(r.additionalShifts!==undefined&&!Array.isArray(r.additionalShifts))throw new Error("Invalid additional shifts in backup.");for(const shift of r.additionalShifts||[]){if(!shift||typeof shift.branchId!=="string"||typeof shift.shiftId!=="string"||typeof shift.startTime!=="string"||typeof shift.endTime!=="string"||!Number.isFinite(shift.standardHours))throw new Error("Invalid additional shift in backup.");if(shift.coworkerIds!==undefined&&(!Array.isArray(shift.coworkerIds)||!shift.coworkerIds.every(id=>typeof id==="string")))throw new Error("Invalid coworker assignment in local data.");}}
 const coworkers=(v.coworkers||[]).map((person:Coworker)=>({...person}));
 const records=v.records.map(record=>{
  const legacy=record.otherShiftCoworkerIds||[];
  const rawAssignments:OtherShiftCoworkerAssignment[]=record.otherShiftCoworkers||legacy.map(coworkerId=>({coworkerId,shiftName:""}));
  const otherShiftCoworkers=rawAssignments.map((person:OtherShiftCoworkerAssignment)=>{
   const isFullDay=person.fullDay===true||person.shiftName.trim().toLocaleLowerCase()==="full day";
   const assignedBranch=(v.branches||[]).find(branch=>branch.id===person.branchId);
   const matching=assignedBranch
    ?assignedBranch.shifts.filter(shift=>shift.name.trim().toLocaleLowerCase()===person.shiftName.trim().toLocaleLowerCase()).map(shift=>({branch:assignedBranch,shift}))
    :(v.branches||[]).flatMap(branch=>branch.shifts.filter(shift=>shift.name.trim().toLocaleLowerCase()===person.shiftName.trim().toLocaleLowerCase()).map(shift=>({branch,shift})));
   const inferred=matching.length===1?matching[0]:undefined;
   const uniqueFullDayBranch=!person.branchId&&isFullDay&&(v.branches||[]).length===1?(v.branches||[])[0]:undefined;
   const branchId=person.branchId||inferred?.branch.id||uniqueFullDayBranch?.id;
   const shiftId=isFullDay?undefined:(person.shiftId||inferred?.shift.id);
   return {...person,branchId,shiftId,fullDay:isFullDay,shiftName:isFullDay?"Full Day":(inferred?.shift.name||person.shiftName)};
  });
  const {otherShiftCoworkerIds:_legacyIds,...cleanRecord}=record;
  return {...cleanRecord,coworkerIds:record.coworkerIds||[],coworkerOffIds:record.coworkerOffIds||[],otherShiftCoworkers,additionalShifts:record.additionalShifts?.map(shift=>({...shift,coworkerIds:shift.coworkerIds||[]}))};
 });
 return {...v,coworkers,records,settings:{...v.settings,showSeconds:v.settings.showSeconds===true,offWeekdays:Array.isArray(v.settings.offWeekdays)?v.settings.offWeekdays:[]}} as AppData;
}
export function downloadText(filename:string,content:string,type:string){
 const blob=new Blob([content],{type});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=filename;a.click();URL.revokeObjectURL(url);
}
export function formatTime(value:string|undefined,format:"12"|"24"){
 if(!value)return "—";const [h,m]=value.split(":").map(Number);if(!Number.isFinite(h)||!Number.isFinite(m))return "—";if(format==="24")return value;
 return `${String(h%12||12).padStart(2,"0")}:${String(m).padStart(2,"0")} ${h>=12?"PM":"AM"}`;
}
export function durationMinutes(start?:string,end?:string){
 if(!start||!end)return 0;const [sh,sm]=start.split(":").map(Number);const [eh,em]=end.split(":").map(Number);if(![sh,sm,eh,em].every(Number.isFinite))return 0;let n=eh*60+em-(sh*60+sm);if(n<0)n+=1440;return n;
}
export function hoursLabel(minutes:number){const h=Math.floor(minutes/60),m=minutes%60;return m?`${h}h ${String(m).padStart(2,"0")}m`:`${h}h`;}
export function dateLabel(date:string,options?:Intl.DateTimeFormatOptions){return new Date(date+"T12:00:00").toLocaleDateString("en-GB",options||{day:"numeric",month:"short",year:"numeric"});}
