import {useEffect,useMemo,useRef,useState} from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { StatusBar, Style as StatusBarStyle } from "@capacitor/status-bar";
import {Activity,AlarmClock,CalendarDays,Check,ChevronDown,ChevronLeft,ChevronRight,Clock3,CloudUpload,Download,FileJson,FileSpreadsheet,FileText,Pencil,Plus,Settings2,ShieldCheck,Store,Trash2,Upload,UserRound,Users,X} from "lucide-react";
import {Bar,BarChart,CartesianGrid,Cell,Pie,PieChart,ResponsiveContainer,Tooltip,XAxis,YAxis} from "recharts";
import {jsPDF} from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";
import type {AppData,Branch,DayRecord,DayType,OtherShiftCoworkerAssignment,WorkShiftEntry} from "./types";
import {createStarterData,dateLabel,downloadText,durationMinutes,formatTime,hoursLabel,loadData,preserveBeforeRestore,saveData,validateAppData} from "./storage";
import {APP_VERSION,checkLatestAppUpdate,downloadAppUpdate,installDownloadedUpdate,isNewerAppVersion,type AppUpdate} from "./update";

type Page="calendar"|"reports"|"profile"|"configure"|"backup";
type ExportFeedback={status:"loading"|"success"|"error";title:string;message:string;fileName?:string};
type CoworkerDayReport={date:string;status:"Work"|"Off";shifts:string[];withMe:boolean;otherShift:boolean;minutes:number};
type CoworkerReportRow={coworker:{id:string;name:string};history:CoworkerDayReport[];workedDays:number;offDays:number;shiftCount:number;withMeDays:number;otherShiftDays:number;totalMinutes:number};
type DownloadsPlugin = {
 saveFile(options:{fileName:string;mimeType:string;base64Data:string}):Promise<{uri:string;fileName:string;relativePath:string}>;
};
const Downloads=registerPlugin<DownloadsPlugin>("Downloads");

const today=()=>{const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");};
const newId=()=>crypto.randomUUID();
const monthFirst=(d:Date)=>new Date(d.getFullYear(),d.getMonth(),1);
const monthString=(d:Date)=>d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0");
const shiftEntries=(r:DayRecord):WorkShiftEntry[]=>r.type==="work"?[{branchId:r.branchId||"",shiftId:r.shiftId||"",startTime:r.startTime||"",endTime:r.endTime||"",standardHours:r.standardHours,coworkerIds:r.coworkerIds||[]},...(r.additionalShifts||[])]:[];
// Deduct overlapping time only when shifts belong to the same branch.
// This counts the branch's covered time once (e.g. 09:00–16:00 + 15:00–22:00 = 13h).
const overlappingShiftMinutes=(entries:WorkShiftEntry[])=>{
 const groups=new Map<string,{start:number;end:number}[]>();
 for(const entry of entries){
  const duration=durationMinutes(entry.startTime,entry.endTime);
  if(duration<=0)continue;
  const [hour,minute]=entry.startTime.split(":").map(Number);
  if(!Number.isFinite(hour)||!Number.isFinite(minute))continue;
  const start=hour*60+minute;
  const group=groups.get(entry.branchId)||[];
  group.push({start,end:start+duration});
  groups.set(entry.branchId,group);
 }
 let overlap=0;
 for(const intervals of groups.values()){
  intervals.sort((a,b)=>a.start-b.start||a.end-b.end);
  let currentEnd=-1;
  for(const interval of intervals){
   if(interval.start<currentEnd)overlap+=Math.max(0,Math.min(currentEnd,interval.end)-interval.start);
   currentEnd=Math.max(currentEnd,interval.end);
  }
 }
 return overlap;
};
const coveredShiftMinutes=(entries:WorkShiftEntry[])=>Math.max(0,entries.reduce((total,s)=>total+durationMinutes(s.startTime,s.endTime),0)-overlappingShiftMinutes(entries));
const fullDayMinutes=(branch?:Branch)=>branch?coveredShiftMinutes(branch.shifts.map(shift=>({branchId:branch.id,shiftId:shift.id,startTime:shift.startTime,endTime:shift.endTime,standardHours:branch.standardHours}))):0;
const minutes=(r:DayRecord)=>r.type==="work"?coveredShiftMinutes(shiftEntries(r))+r.extraMinutes:0;
const standardMinutes=(r:DayRecord)=>r.type==="work"?Math.max(0,shiftEntries(r).reduce((total,s)=>total+s.standardHours*60,0)-overlappingShiftMinutes(shiftEntries(r))):0;
const overtime=(r:DayRecord)=>Math.max(0,minutes(r)-standardMinutes(r));
const extraChoices=Array.from({length:49},(_,i)=>i*15);
const weekdayNamesMonday=["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
const weekdayNamesSunday=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
const formatBytes=(bytes:number)=>bytes>=1024*1024?(bytes/(1024*1024)).toFixed(1)+" MB":Math.max(1,Math.round(bytes/1024))+" KB";
const branchHue=(value:string)=>{
 let hash=0;for(let i=0;i<value.length;i++)hash=(hash*31+value.charCodeAt(i))>>>0;
 return "hsl("+hash%360+" 74% 62%)";
};
const encodeBase64Utf8=(value:string)=>{
 const bytes=new TextEncoder().encode(value);
 let binary="";
 for(let offset=0;offset<bytes.length;offset+=0x8000)binary+=String.fromCharCode(...bytes.subarray(offset,offset+0x8000));
 return btoa(binary);
};

// Save reports directly into the public Downloads/ShiftLog folder on Android.
// Android's MediaStore Downloads API handles scoped storage without a folder picker.
const saveGeneratedFile=async(fileName:string,mimeType:string,base64Data:string)=>{
 return await Downloads.saveFile({fileName,mimeType,base64Data});
};

export default function App(){
 const [data,setData]=useState<AppData>(()=>loadData());
 const [profileNameDraft,setProfileNameDraft]=useState(()=>loadData().settings.userName);
 const [page,setPage]=useState<Page>("calendar");
 const [month,setMonth]=useState(()=>monthFirst(new Date()));
 const [selectedDate,setSelectedDate]=useState(today());
 const [draft,setDraft]=useState<DayRecord|null>(null);
 const [editing,setEditing]=useState(false);
 const [branchDraft,setBranchDraft]=useState<Branch|null>(null);
 const [coworkerNameDraft,setCoworkerNameDraft]=useState("");
 const [editingCoworkerId,setEditingCoworkerId]=useState<string|null>(null);
 const [coworkerEditNameDraft,setCoworkerEditNameDraft]=useState("");
 const [reportStartDate,setReportStartDate]=useState(()=>today().slice(0,7)+"-01");
 const [reportEndDate,setReportEndDate]=useState(today());
 const [reportMode,setReportMode]=useState<"personal"|"team">("personal");
 const [selectedTeamCoworkerId,setSelectedTeamCoworkerId]=useState("all");
 const [exportFormat,setExportFormat]=useState<"12"|"24">("24");
 const [exportOpen,setExportOpen]=useState(false);
 const [notice,setNotice]=useState("");
 const [exportFeedback,setExportFeedback]=useState<ExportFeedback|null>(null);
 const [pendingImport,setPendingImport]=useState<AppData|null>(null);
 const fileRef=useRef<HTMLInputElement>(null);
 const detailCardRef=useRef<HTMLDivElement>(null);
 type UpdateStatus="checking"|"available"|"downloading"|"downloaded"|"upToDate"|"error";
 const [updateStatus,setUpdateStatus]=useState<UpdateStatus>("checking");
 const [availableUpdate,setAvailableUpdate]=useState<AppUpdate|null>(null);
 const [updateProgress,setUpdateProgress]=useState(0);
 const [downloadedUpdateUri,setDownloadedUpdateUri]=useState<string|null>(null);
 const [updateError,setUpdateError]=useState("");
 const modalIsOpen=editing||branchDraft!==null||exportOpen||pendingImport!==null;
 const showExportLoading=async(title:string)=>{
  setExportFeedback({status:"loading",title,message:"Preparing your file…"});
  await new Promise<void>(resolve=>window.requestAnimationFrame(()=>resolve()));
 };
 const showExportSuccess=(title:string,fileName:string,message:string)=>setExportFeedback({status:"success",title,message,fileName});
 const showExportError=(title:string,message:string)=>setExportFeedback({status:"error",title,message});
 useEffect(()=>{
  if(!modalIsOpen)return;
  const root=document.documentElement;
  const body=document.body;
  const previousRootOverflow=root.style.overflow;
  const previousBodyOverflow=body.style.overflow;
  const previousRootOverscroll=root.style.overscrollBehavior;
  const previousBodyOverscroll=body.style.overscrollBehavior;
  root.style.overflow="hidden";
  body.style.overflow="hidden";
  root.style.overscrollBehavior="none";
  body.style.overscrollBehavior="none";
  return()=>{
   root.style.overflow=previousRootOverflow;
   body.style.overflow=previousBodyOverflow;
   root.style.overscrollBehavior=previousRootOverscroll;
   body.style.overscrollBehavior=previousBodyOverscroll;
  };
 },[modalIsOpen]);
 const checkForUpdates=async()=>{
  setUpdateStatus("checking");setUpdateError("");setDownloadedUpdateUri(null);setAvailableUpdate(null);
  try{
   const latest=await checkLatestAppUpdate();
   if(!latest)throw new Error("No Android APK release is available yet.");
   setAvailableUpdate(latest);
   setUpdateStatus(isNewerAppVersion(latest.tagName,APP_VERSION)?"available":"upToDate");
  }catch(error){
   setUpdateStatus("error");
   setUpdateError(error instanceof Error?error.message:"Could not check for updates. Check your internet connection and try again.");
  }
 };
 const downloadUpdate=async()=>{
  if(!availableUpdate)return;
  setUpdateStatus("downloading");setUpdateProgress(0);setUpdateError("");
  try{
   const uri=await downloadAppUpdate(availableUpdate,setUpdateProgress);
   setDownloadedUpdateUri(uri);setUpdateProgress(100);setUpdateStatus("downloaded");
  }catch(error){
   setUpdateStatus("error");
   setUpdateError(error instanceof Error?error.message:"The update could not be downloaded or verified. Please try again.");
  }
 };
 const installUpdate=async()=>{
  if(!downloadedUpdateUri)return;
  try{await installDownloadedUpdate(downloadedUpdateUri);}
  catch(error){
   setUpdateStatus("error");
   setUpdateError(error instanceof Error?error.message:"Android could not open the installer. Check the app's permission to install unknown apps.");
  }
 };
 const handleUpdateAction=()=>{
  if(updateStatus==="available")void downloadUpdate();
  else if(updateStatus==="downloaded")void installUpdate();
  else void checkForUpdates();
 };
 useEffect(()=>{void checkForUpdates();},[]);
 useEffect(()=>{saveData(data);},[data]);
 useEffect(()=>{
  if(!Capacitor.isNativePlatform())return;
  let active=true;
  const syncSystemBars=async()=>{
   // Use a consistent edge-to-edge layout on Android, including Android 15+.
   // The fixed status-bar guard paints the system area; app-shell padding keeps
   // the page content below it even when Android reports overlays=false.
   try{await StatusBar.setOverlaysWebView({overlay:true});}catch{}
   try{await StatusBar.setStyle({style:StatusBarStyle.Dark});}catch{}
   try{
    const info=await StatusBar.getInfo();
    const inset=Math.max(Number(info.height)||24,24);
    if(active)document.documentElement.style.setProperty("--statusbar-inset",`${inset}px`);
   }catch{if(active)document.documentElement.style.setProperty("--statusbar-inset","24px");}
  };
  void syncSystemBars();
  return()=>{active=false;};
 },[]);
 const [now,setNow]=useState(new Date());
 useEffect(()=>{const t=window.setInterval(()=>setNow(new Date()),data.settings.showSeconds?1000:30000);return()=>window.clearInterval(t);},[data.settings.showSeconds]);
 const recordsMap=useMemo(()=>new Map(data.records.map(r=>[r.date,r])),[data.records]);
 const branchOf=(branchId?:string)=>data.branches.find(b=>b.id===branchId);
 const coworkerNames=(ids?:string[])=>data.coworkers.filter(person=>(ids||[]).includes(person.id)).map(person=>person.name);
 const selectedRecord=recordsMap.get(selectedDate)||(data.settings.offWeekdays.includes(new Date(selectedDate+"T12:00:00").getDay())?{date:selectedDate,type:"off" as const,extraMinutes:0,standardHours:0,note:"Regular day off",updatedAt:""}:undefined);
 const branchName=(r:DayRecord)=>branchOf(r.branchId)?.name||"";
 const shiftName=(r:DayRecord)=>branchOf(r.branchId)?.shifts.find(s=>s.id===r.shiftId)?.name||"";
 const sumMinutes=(rs:DayRecord[])=>rs.reduce((n,r)=>n+minutes(r),0);
 const sumOvertime=(rs:DayRecord[])=>rs.reduce((n,r)=>n+overtime(r),0);
 const workDays=(rs:DayRecord[])=>rs.filter(r=>r.type==="work").length;
 const offDays=(rs:DayRecord[])=>rs.filter(r=>r.type!=="work").length;

 const openDay=(date:string)=>{
  setSelectedDate(date);
  const old=recordsMap.get(date);
  if(old){
   // Saved dates show their inline details first; editing is started from that panel.
   setEditing(false);
   requestAnimationFrame(()=>detailCardRef.current?.scrollIntoView({behavior:"smooth",block:"start"}));
   return;
  }
  // Dates without a saved entry go straight to the shift-entry panel.
  const b=data.branches[0],s=b?.shifts[0];
  const isRegularOff=data.settings.offWeekdays.includes(new Date(date+"T12:00:00").getDay());
  setDraft({date,type:isRegularOff?"off":"work",branchId:b?.id,shiftId:s?.id,startTime:s?.startTime||"",endTime:s?.endTime||"",extraMinutes:0,standardHours:b?.standardHours||0,coworkerOffIds:[],note:"",updatedAt:new Date().toISOString()});
  setEditing(true);
 };
 const editDay=(date:string)=>{
  const record=recordsMap.get(date);
  if(!record)return;
  setDraft({...record,coworkerOffIds:[...(record.coworkerOffIds||[])],otherShiftCoworkers:(record.otherShiftCoworkers||[]).map(person=>({...person})),additionalShifts:record.additionalShifts?.map(shift=>({...shift}))});
  setEditing(true);
 };
 const changeBranch=(branchId:string)=>{
  const b=data.branches.find(x=>x.id===branchId),s=b?.shifts[0];
  setDraft(p=>p?{...p,branchId,shiftId:s?.id,startTime:s?.startTime||"",endTime:s?.endTime||"",standardHours:b?.standardHours||0}:p);
 };
 const changeShift=(shiftId:string)=>{
  const b=branchOf(draft?.branchId),s=b?.shifts.find(x=>x.id===shiftId);
  setDraft(p=>p?{...p,shiftId,startTime:s?.startTime||"",endTime:s?.endTime||"",standardHours:b?.standardHours||p.standardHours}:p);
 };
 const changeAdditionalBranch=(index:number,branchId:string)=>{
  const branch=branchOf(branchId),shift=branch?.shifts[0];
  setDraft(p=>p?{...p,additionalShifts:(p.additionalShifts||[]).map((entry,i)=>i===index?{branchId,shiftId:shift?.id||"",startTime:shift?.startTime||"",endTime:shift?.endTime||"",standardHours:branch?.standardHours||0,coworkerIds:entry.coworkerIds||[]}:entry)}:p);
 };
 const changeAdditionalShift=(index:number,shiftId:string)=>{
  setDraft(p=>{if(!p)return p;const entry=p.additionalShifts?.[index];if(!entry)return p;const branch=branchOf(entry.branchId),shift=branch?.shifts.find(s=>s.id===shiftId);return {...p,additionalShifts:(p.additionalShifts||[]).map((item,i)=>i===index&&shift?{...item,shiftId,startTime:shift.startTime,endTime:shift.endTime,standardHours:branch?.standardHours||item.standardHours}:item)};});
 };
 const addAnotherShift=()=>{
  setDraft(p=>{if(!p)return p;const branch=branchOf(p.branchId)||data.branches[0];if(!branch){setNotice("Add a branch and shift template in Configure first.");return p;}const used=[p.shiftId,...(p.additionalShifts||[]).filter(x=>x.branchId===branch.id).map(x=>x.shiftId)];const shift=branch.shifts.find(s=>s.name.toLowerCase().includes("2nd")&&!used.includes(s.id))||branch.shifts.find(s=>!used.includes(s.id))||branch.shifts[0];if(!shift){setNotice("Add shift templates in Configure first.");return p;}const entry:WorkShiftEntry={branchId:branch.id,shiftId:shift.id,startTime:shift.startTime,endTime:shift.endTime,standardHours:branch.standardHours,coworkerIds:[]};return {...p,additionalShifts:[...(p.additionalShifts||[]),entry]};});
 };
 const removeAdditionalShift=(index:number)=>setDraft(p=>p?{...p,additionalShifts:(p.additionalShifts||[]).filter((_,i)=>i!==index)}:p);
 const addOtherShiftCoworker=()=>setDraft(p=>{if(!p)return p;const branch=data.branches[0];const shift=branch?.shifts[0];return {...p,otherShiftCoworkers:[...(p.otherShiftCoworkers||[]),{coworkerId:"",branchId:branch?.id||"",shiftId:shift?.id||"",shiftName:shift?.name||"",fullDay:false}]};});
 const updateOtherShiftCoworker=(index:number,changes:Partial<OtherShiftCoworkerAssignment>)=>setDraft(p=>p?{...p,otherShiftCoworkers:(p.otherShiftCoworkers||[]).map((person,i)=>i===index?{...person,...changes}:person),coworkerOffIds:changes.coworkerId?[...(p.coworkerOffIds||[]).filter(id=>id!==changes.coworkerId)]:p.coworkerOffIds}:p);
 const changeCoworkerOffIds=(coworkerOffIds:string[])=>setDraft(p=>{
  if(!p)return p;
  const offIds=new Set(coworkerOffIds);
  return {...p,coworkerOffIds,coworkerIds:(p.coworkerIds||[]).filter(id=>!offIds.has(id)),additionalShifts:(p.additionalShifts||[]).map(shift=>({...shift,coworkerIds:(shift.coworkerIds||[]).filter(id=>!offIds.has(id))})),otherShiftCoworkers:(p.otherShiftCoworkers||[]).filter(person=>!offIds.has(person.coworkerId))};
 });

  const changeOtherShiftBranch=(index:number,branchId:string)=>{
   const branch=branchOf(branchId);
   setDraft(p=>p?{...p,otherShiftCoworkers:(p.otherShiftCoworkers||[]).map((person,i)=>{
    if(i!==index)return person;
    if(person.fullDay)return {...person,branchId,shiftId:undefined,shiftName:"Full Day"};
    const matching=branch?.shifts.find(shift=>shift.name.trim().toLocaleLowerCase()===person.shiftName.trim().toLocaleLowerCase())||branch?.shifts[0];
    return {...person,branchId,shiftId:matching?.id||"",shiftName:matching?.name||"",fullDay:false};
   })}:p);
  };
  const changeOtherShiftSelection=(index:number,value:string)=>{
   setDraft(p=>p?{...p,otherShiftCoworkers:(p.otherShiftCoworkers||[]).map((person,i)=>{
    if(i!==index)return person;
    if(value==="__SHIFTLOG_FULL_DAY__")return {...person,fullDay:true,shiftId:undefined,shiftName:"Full Day"};
    const branch=data.branches.find(item=>item.id===person.branchId);
    const shift=branch?.shifts.find(item=>item.id===value);
    return {...person,fullDay:false,shiftId:shift?.id||"",shiftName:shift?.name||""};
   })}:p);
  };

 const removeOtherShiftCoworker=(index:number)=>setDraft(p=>p?{...p,otherShiftCoworkers:(p.otherShiftCoworkers||[]).filter((_,i)=>i!==index)}:p);
 const saveProfileName=()=>{
  const name=profileNameDraft.trim();
  if(!name){setNotice("Enter your name before saving your profile.");return;}
  setProfileNameDraft(name);
  setData(p=>({...p,settings:{...p.settings,userName:name}}));
  setNotice("Profile name saved and added to your reports.");
 };
 const saveDay=()=>{
  if(!draft)return;
  if(draft.type==="work"&&(!draft.branchId||!draft.shiftId||!draft.startTime||!draft.endTime)){setNotice("Select a branch and shift, then set its start and end times in Configure.");return;}
  if(draft.type==="work"&&(draft.additionalShifts||[]).some(s=>!s.branchId||!s.shiftId||!s.startTime||!s.endTime)){setNotice("Complete the branch, shift, start and end times for every additional shift.");return;}
  setData(p=>({...p,records:[...p.records.filter(r=>r.date!==draft.date),{...draft,coworkerIds:draft.coworkerIds||[],coworkerOffIds:(draft.coworkerOffIds||[]).filter(id=>data.coworkers.some(person=>person.id===id)),otherShiftCoworkers:(draft.otherShiftCoworkers||[]).filter(person=>person.coworkerId).map(person=>({...person})),additionalShifts:(draft.additionalShifts||[]).map(shift=>({...shift,coworkerIds:shift.coworkerIds||[]})),updatedAt:new Date().toISOString()}].sort((a,b)=>a.date.localeCompare(b.date))}));
  setEditing(false);setSelectedDate(draft.date);setNotice("Day record saved.");
 };
 const deleteDay=()=>{
  if(!draft)return;setData(p=>({...p,records:p.records.filter(r=>r.date!==draft.date)}));setEditing(false);setNotice("Day record deleted.");
 };
 const saveBranch=()=>{
  if(!branchDraft?.name.trim()){setNotice("Enter a branch name.");return;}
  if(branchDraft.shifts.some(s=>!s.name.trim())){setNotice("Every shift needs a name.");return;}
  setData(p=>({...p,branches:p.branches.some(b=>b.id===branchDraft.id)?p.branches.map(b=>b.id===branchDraft.id?branchDraft:b):[...p.branches,branchDraft]}));
  setBranchDraft(null);setNotice("Branch settings saved.");
 };
 const removeBranch=(branchId:string)=>{
  if(data.records.some(r=>r.branchId===branchId||(r.additionalShifts||[]).some(s=>s.branchId===branchId))){setNotice("This branch is used by saved records. Keep it to preserve report history.");return;}
  setData(p=>({...p,branches:p.branches.filter(b=>b.id!==branchId)}));setNotice("Branch removed.");
 };
 const addCoworker=()=>{
  const name=coworkerNameDraft.trim();
  if(!name){setNotice("Enter a coworker name.");return;}
  if(data.coworkers.some(person=>person.name.toLocaleLowerCase()===name.toLocaleLowerCase())){setNotice("That coworker is already in your list.");return;}
  setData(p=>({...p,coworkers:[...p.coworkers,{id:newId(),name}]}));
  setCoworkerNameDraft("");setNotice("Coworker saved on this device.");
 };
 const startEditCoworker=(person:{id:string;name:string})=>{setEditingCoworkerId(person.id);setCoworkerEditNameDraft(person.name);};
 const cancelEditCoworker=()=>{setEditingCoworkerId(null);setCoworkerEditNameDraft("");};
 const saveCoworkerEdit=()=>{
  const coworkerId=editingCoworkerId;
  const name=coworkerEditNameDraft.trim();
  if(!coworkerId)return;
  if(!name){setNotice("Enter a coworker name.");return;}
  if(data.coworkers.some(person=>person.id!==coworkerId&&person.name.trim().toLocaleLowerCase()===name.toLocaleLowerCase())){setNotice("That coworker name is already in your list.");return;}
  setData(p=>({...p,coworkers:p.coworkers.map(person=>person.id===coworkerId?{...person,name}:person)}));
  cancelEditCoworker();setNotice("Coworker name updated. Existing shift and report assignments were kept.");
 };
 const removeCoworker=(coworkerId:string)=>{
  setData(p=>({...p,coworkers:p.coworkers.filter(person=>person.id!==coworkerId),records:p.records.map(record=>({...record,coworkerIds:(record.coworkerIds||[]).filter(id=>id!==coworkerId),coworkerOffIds:(record.coworkerOffIds||[]).filter(id=>id!==coworkerId),otherShiftCoworkers:(record.otherShiftCoworkers||[]).filter(person=>person.coworkerId!==coworkerId),otherShiftCoworkerIds:(record.otherShiftCoworkerIds||[]).filter(id=>id!==coworkerId),additionalShifts:(record.additionalShifts||[]).map(shift=>({...shift,coworkerIds:(shift.coworkerIds||[]).filter(id=>id!==coworkerId)}))}))}));
  setDraft(p=>p?({...p,coworkerIds:(p.coworkerIds||[]).filter(id=>id!==coworkerId),coworkerOffIds:(p.coworkerOffIds||[]).filter(id=>id!==coworkerId),otherShiftCoworkers:(p.otherShiftCoworkers||[]).filter(person=>person.coworkerId!==coworkerId),otherShiftCoworkerIds:(p.otherShiftCoworkerIds||[]).filter(id=>id!==coworkerId),additionalShifts:(p.additionalShifts||[]).map(shift=>({...shift,coworkerIds:(shift.coworkerIds||[]).filter(id=>id!==coworkerId)}))}):p);
  setNotice("Coworker and their saved shift selections were removed.");
 };

 const makeBackup=async()=>{
  await showExportLoading("Preparing JSON backup");
  // JSON is a full backup: include the coworker directory and every assignment.
  const output={...data,app:"ShiftLog",exportedAt:new Date().toISOString()};
  const name="shiftlog-backup-"+today()+".json";
  const serialized=JSON.stringify(output,null,2);
  try{
   if(Capacitor.isNativePlatform()){
    const saved=await saveGeneratedFile(name,"application/json",encodeBase64Utf8(serialized));
    showExportSuccess("Backup saved successfully",saved.fileName,"Saved in Downloads / ShiftLog.");
   }else{
    downloadText(name,serialized,"application/json");
    showExportSuccess("Backup download started",name,"Your browser has started the download.");
   }
  }catch(error){
   const message=error instanceof Error?error.message:"Could not save the JSON backup.";
   showExportError("Backup export failed",message);
  }
 };
 const readBackup=async(file?:File)=>{
  if(!file)return;
  try{
   const parsed=JSON.parse(await file.text()) as Partial<AppData>;
   const imported=validateAppData(parsed);
   // Older backups predate coworker backups; keep this device's directory when restoring one.
   if(!Array.isArray(parsed.coworkers))imported.coworkers=data.coworkers;
   setPendingImport(imported);
  }
  catch(e){setNotice(e instanceof Error?e.message:"Could not read this JSON backup.");}
  if(fileRef.current)fileRef.current.value="";
 };
 const restoreBackup=()=>{
  if(!pendingImport)return;
  try{preserveBeforeRestore(data);}
  catch{setNotice("Could not create a safety copy of the current data. Restore was cancelled.");return;}
  setData(pendingImport);setProfileNameDraft(pendingImport.settings.userName);setPendingImport(null);setPage("calendar");setNotice("Backup restored. A copy of the previous data was kept on this device.");
 };

 const validReportRange=Boolean(reportStartDate&&reportEndDate&&reportStartDate<=reportEndDate);
 const reportDayRows=useMemo(()=>{
  if(!validReportRange)return [] as {date:string;record:DayRecord|null}[];
  const result:{date:string;record:DayRecord|null}[]=[];
  const start=new Date(reportStartDate+"T12:00:00");
  const end=new Date(reportEndDate+"T12:00:00");
  const fmt=(d:Date)=>d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
  for(const cursor=new Date(start);cursor<=end;cursor.setDate(cursor.getDate()+1)){
   const date=fmt(cursor);
   const saved=recordsMap.get(date);
   const record=saved||(
    data.settings.offWeekdays.includes(cursor.getDay())
     ?{date,type:"off" as const,extraMinutes:0,standardHours:0,note:"Regular day off",updatedAt:""}
     :null
   );
   result.push({date,record});
  }
  return result;
 },[validReportRange,reportStartDate,reportEndDate,recordsMap,data.settings.offWeekdays]);
 const reportRecords=useMemo(
  ()=>reportDayRows.flatMap(day=>day.record?[day.record]:[]),
  [reportDayRows]
 );

 const coworkerReportRows=useMemo(()=>{
   const inRange=data.records.filter(record=>record.date>=reportStartDate&&record.date<=reportEndDate);
   return data.coworkers.map(coworker=>{
    type MutableDay={shifts:Map<string,{label:string;minutes:number}>;withMe:boolean;otherShift:boolean;off:boolean;worked:boolean};
    const byDate=new Map<string,MutableDay>();
    const getDay=(date:string)=>{
     let day=byDate.get(date);
     if(!day){day={shifts:new Map<string,{label:string;minutes:number}>(),withMe:false,otherShift:false,off:false,worked:false};byDate.set(date,day);}
     return day;
    };
    const addWork=(date:string,key:string,label:string,minutesWorked:number,source:"withMe"|"otherShift")=>{
     const day=getDay(date);day.worked=true;
     if(!day.shifts.has(key))day.shifts.set(key,{label,minutes:Math.max(0,minutesWorked)});
     if(source==="withMe")day.withMe=true;else day.otherShift=true;
    };
    for(const record of inRange){
     if(record.type==="work"){
      for(const entry of shiftEntries(record)){
       if(!(entry.coworkerIds||[]).includes(coworker.id))continue;
       const branch=data.branches.find(item=>item.id===entry.branchId);
       const shift=branch?.shifts.find(item=>item.id===entry.shiftId);
       addWork(record.date,entry.branchId+"::"+entry.shiftId,[branch?.name,shift?.name||"Shift"].filter(Boolean).join(" · "),durationMinutes(entry.startTime,entry.endTime),"withMe");
      }
     }
     for(const assignment of record.otherShiftCoworkers||[]){
      if(assignment.coworkerId!==coworker.id)continue;
      const branch=data.branches.find(item=>item.id===assignment.branchId);
      const isFullDay=assignment.fullDay===true||assignment.shiftName.trim().toLocaleLowerCase()==="full day";
      const shift=branch?.shifts.find(item=>item.id===assignment.shiftId)||branch?.shifts.find(item=>item.name.trim().toLocaleLowerCase()===assignment.shiftName.trim().toLocaleLowerCase());
      const workedMinutes=isFullDay?fullDayMinutes(branch):shift?durationMinutes(shift.startTime,shift.endTime):0;
      const shiftLabel=[branch?.name,isFullDay?"Full Day":shift?.name||assignment.shiftName||"Shift not set"].filter(Boolean).join(" · ");
      const shiftKey=(assignment.branchId||"legacy")+"::"+(isFullDay?"FULL_DAY":assignment.shiftId||shift?.id||assignment.shiftName);
      addWork(record.date,shiftKey,shiftLabel,workedMinutes,"otherShift");
     }
     if((record.coworkerOffIds||[]).includes(coworker.id))getDay(record.date).off=true;
    }
    const history=Array.from(byDate.entries()).map(([date,day])=>{
     const isOff=day.off;
     const assignments=Array.from(day.shifts.values());
     return {date,status:isOff?"Off" as const:day.worked?"Work" as const:"Off" as const,shifts:isOff?[]:assignments.map(item=>item.label).sort((a,b)=>a.localeCompare(b)),minutes:isOff?0:assignments.reduce((total,item)=>total+item.minutes,0),withMe:!isOff&&day.worked&&day.withMe,otherShift:!isOff&&day.worked&&day.otherShift};
    }).sort((a,b)=>b.date.localeCompare(a.date));
    return {coworker:{id:coworker.id,name:coworker.name},history,workedDays:history.filter(day=>day.status==="Work").length,offDays:history.filter(day=>day.status==="Off").length,shiftCount:history.reduce((total,day)=>total+day.shifts.length,0),withMeDays:history.filter(day=>day.withMe).length,otherShiftDays:history.filter(day=>day.otherShift).length,totalMinutes:history.reduce((total,day)=>total+day.minutes,0)} satisfies CoworkerReportRow;
   }).sort((a,b)=>a.coworker.name.localeCompare(b.coworker.name));
  },[data.coworkers,data.records,data.branches,reportStartDate,reportEndDate]);
  const visibleTeamRows=selectedTeamCoworkerId==="all"?coworkerReportRows:coworkerReportRows.filter(row=>row.coworker.id===selectedTeamCoworkerId);
 const selectedTeamRow=selectedTeamCoworkerId==="all"?null:visibleTeamRows[0]||null;
 const teamWorkDayTotal=visibleTeamRows.reduce((total,row)=>total+row.workedDays,0);
 const teamOffDayTotal=visibleTeamRows.reduce((total,row)=>total+row.offDays,0);
 const teamShiftTotal=visibleTeamRows.reduce((total,row)=>total+row.shiftCount,0);
 const teamTotalMinutes=visibleTeamRows.reduce((total,row)=>total+row.totalMinutes,0);

 type ExportRow = {
  Date:string; Day:string; "User Name":string; Status:string; Branch:string; Shift:string;
  Start:string; End:string; "Shift Hours":number|string; "Overlap Deducted":number|string; "Extra Hours":number|string;
  "Daily Total Hours":number|string; "Daily Overtime":number|string; Notes:string;
 };
 const buildExportData=(format:"12"|"24")=>{
  if(!validReportRange)throw new Error("Choose a valid report date range first.");
  const startDate=new Date(reportStartDate+"T12:00:00");
  const endDate=new Date(reportEndDate+"T12:00:00");
  const keyOf=(d:Date)=>d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
  const from=reportStartDate,to=reportEndDate;
  const rows:ExportRow[]=[];
  const branchTotals=new Map<string,{branch:string;shifts:number;standard:number;shiftMinutes:number;extraMinutes:number;totalMinutes:number}>();
  let calendarDays=0,workDayCount=0,offDayCount=0,holidayCount=0,noEntryCount=0;
  let shiftMinutesTotal=0,extraMinutesTotal=0,totalMinutesTotal=0,standardMinutesTotal=0,overtimeMinutesTotal=0,shiftCount=0;
  for(const cursor=new Date(startDate);cursor<=endDate;cursor.setDate(cursor.getDate()+1)){
   const date=keyOf(cursor);
   calendarDays++;
   const saved=recordsMap.get(date);
   const regularOff=!saved&&data.settings.offWeekdays.includes(cursor.getDay());
   const weekday=cursor.toLocaleDateString("en-GB",{weekday:"long"});
   const displayDate=dateLabel(date,{day:"2-digit",month:"2-digit",year:"numeric"});
   const record=saved||(regularOff?{date,type:"off" as const,extraMinutes:0,standardHours:0,note:"Regular day off",updatedAt:""}:undefined);
   if(!record){
    noEntryCount++;
    rows.push({Date:displayDate,Day:weekday,"User Name":data.settings.userName,Status:"No Entry",Branch:"",Shift:"",Start:"",End:"","Shift Hours":"","Overlap Deducted":"","Extra Hours":"","Daily Total Hours":"","Daily Overtime":"",Notes:""});
    continue;
   }
   if(record.type==="off"){
    offDayCount++;
    rows.push({Date:displayDate,Day:weekday,"User Name":data.settings.userName,Status:"Off",Branch:"",Shift:"",Start:"",End:"","Shift Hours":"","Overlap Deducted":"","Extra Hours":"","Daily Total Hours":"","Daily Overtime":"",Notes:record.note||"—"});
    continue;
   }
   if(record.type==="holiday"){
    holidayCount++;
    rows.push({Date:displayDate,Day:weekday,"User Name":data.settings.userName,Status:"Holiday",Branch:"",Shift:"",Start:"",End:"","Shift Hours":"","Overlap Deducted":"","Extra Hours":"","Daily Total Hours":"","Daily Overtime":"",Notes:record.note||"—"});
    continue;
   }
   workDayCount++;
   const entries=shiftEntries(record);
   const dayOverlapMinutes=overlappingShiftMinutes(entries);
   const dayShiftMinutes=coveredShiftMinutes(entries);
   const dayStandardMinutes=Math.max(0,entries.reduce((sum,s)=>sum+s.standardHours*60,0)-dayOverlapMinutes);
   const dayExtraMinutes=record.extraMinutes;
   const dayTotalMinutes=dayShiftMinutes+dayExtraMinutes;
   const dayOvertimeMinutes=Math.max(0,dayTotalMinutes-dayStandardMinutes);
   shiftMinutesTotal+=dayShiftMinutes;
   extraMinutesTotal+=dayExtraMinutes;
   totalMinutesTotal+=dayTotalMinutes;
   standardMinutesTotal+=dayStandardMinutes;
   overtimeMinutesTotal+=dayOvertimeMinutes;
   if(entries.length===0){
    rows.push({Date:displayDate,Day:weekday,"User Name":data.settings.userName,Status:"Work",Branch:"",Shift:"",Start:"",End:"","Shift Hours":0,"Overlap Deducted":0,"Extra Hours":dayExtraMinutes/60,"Daily Total Hours":dayTotalMinutes/60,"Daily Overtime":dayOvertimeMinutes/60,Notes:record.note});
   }
   // Calculate branch totals independently so overlap is never deducted across branches.
   const entriesByBranch=new Map<string,WorkShiftEntry[]>();
   for(const entry of entries){
    const group=entriesByBranch.get(entry.branchId)||[];
    group.push(entry);entriesByBranch.set(entry.branchId,group);
   }
   shiftCount+=entries.length;
   for(const [branchId,branchEntries] of entriesByBranch){
    const branch=branchOf(branchId);
    const branchOverlap=overlappingShiftMinutes(branchEntries);
    const branchRaw=branchEntries.reduce((sum,entry)=>sum+durationMinutes(entry.startTime,entry.endTime),0);
    const branchShift=branchRaw-branchOverlap;
    const branchStandard=Math.max(0,branchEntries.reduce((sum,entry)=>sum+entry.standardHours*60,0)-branchOverlap);
    const branchExtra=branchId===record.branchId?dayExtraMinutes:0;
    const current=branchTotals.get(branchId)||{branch:branch?.name||"Unknown branch",shifts:0,standard:0,shiftMinutes:0,extraMinutes:0,totalMinutes:0};
    current.shifts+=branchEntries.length;
    current.standard+=branchStandard/60;
    current.shiftMinutes+=branchShift;
    current.extraMinutes+=branchExtra;
    current.totalMinutes+=branchShift+branchExtra;
    branchTotals.set(branchId,current);
   }
   entries.forEach((entry,index)=>{
    const branch=branchOf(entry.branchId);
    const shift=branch?.shifts.find(s=>s.id===entry.shiftId);
    const mins=durationMinutes(entry.startTime,entry.endTime);
    rows.push({
     Date:displayDate,Day:weekday,"User Name":data.settings.userName,Status:"Work",
     Branch:branch?.name||"Unknown branch",Shift:shift?.name||"Shift",
     Start:formatTime(entry.startTime,format),End:formatTime(entry.endTime,format),
     "Shift Hours":mins/60,"Overlap Deducted":index===0?dayOverlapMinutes/60:"",
     "Extra Hours":index===0?dayExtraMinutes/60:"",
     "Daily Total Hours":index===0?dayTotalMinutes/60:"",
     "Daily Overtime":index===0?dayOvertimeMinutes/60:"",
     Notes:index===0?(record.note||""):""
    });
   });
  }
  const branchRows=Array.from(branchTotals.values()).sort((a,b)=>a.branch.localeCompare(b.branch)).map(b=>({
   Branch:b.branch,Shifts:b.shifts,"Standard Hours":b.standard,"Shift Hours":b.shiftMinutes/60,
   "Extra Hours":b.extraMinutes/60,"Total Hours":b.totalMinutes/60
  }));
  return {
   rows,branchRows,from,to,calendarDays,workDayCount,offDayCount,holidayCount,noEntryCount,shiftCount,
   shiftHours:shiftMinutesTotal/60,extraHours:extraMinutesTotal/60,totalHours:totalMinutesTotal/60,
   standardHours:standardMinutesTotal/60,overtimeHours:overtimeMinutesTotal/60,
   averageHours:workDayCount?totalMinutesTotal/60/workDayCount:0
  };
 };
 const exportExcel=async()=>{
  await showExportLoading("Preparing Excel report");
  try{
   const report=buildExportData(exportFormat);
  const wb=XLSX.utils.book_new();
  const summaryRows=[
   ["SHIFTLOG — FULL PERIOD TIME REPORT"],
   ["User Name",data.settings.userName],
   ["Report Period",dateLabel(report.from)+" — "+dateLabel(report.to)],
   ["Time Format",exportFormat==="12"?"12-hour (AM/PM)":"24-hour"],
   ["Generated At",new Date().toLocaleString("en-GB")],
   [],
   ["PERIOD SUMMARY"],
   ["Calendar Days",report.calendarDays,"Work Days",report.workDayCount,"Off Days",report.offDayCount],
   ["Holidays",report.holidayCount,"No Entry Days",report.noEntryCount,"Recorded Shifts",report.shiftCount],
   ["Shift Hours",report.shiftHours,"Extra Hours",report.extraHours,"Total Working Hours",report.totalHours],
   ["Standard Hours",report.standardHours,"Overtime Hours",report.overtimeHours,"Average Hours / Work Day",Number(report.averageHours.toFixed(2))],
   [],
   ["BRANCH SUMMARY"],
   ["Branch","Shifts","Standard Hours","Shift Hours","Extra Hours","Total Hours"],
   ...report.branchRows.map(b=>[b.Branch,b.Shifts,b["Standard Hours"],b["Shift Hours"],b["Extra Hours"],b["Total Hours"]])
  ];
  const summarySheet=XLSX.utils.aoa_to_sheet(summaryRows);
  summarySheet["!cols"]=[{wch:25},{wch:14},{wch:18},{wch:18},{wch:18},{wch:18}];
  XLSX.utils.book_append_sheet(wb,summarySheet,"Period Summary");
  const detailSheet=XLSX.utils.aoa_to_sheet([
   ["SHIFTLOG — DAILY WORK LOG"],
   ["User Name",data.settings.userName],
   ["Report Period",dateLabel(report.from)+" — "+dateLabel(report.to)],
   ["Time Format",exportFormat==="12"?"12-hour (AM/PM)":"24-hour"],
   [],
   ["ALL DATES IN SELECTED PERIOD"],
   [],
   Object.keys(report.rows[0]||{Date:"",Day:"","User Name":"","Status":"","Branch":"","Shift":"","Start":"","End":"","Shift Hours":"","Overlap Deducted":"","Extra Hours":"","Daily Total Hours":"","Daily Overtime":"",Notes:""})
  ]);
  if(report.rows.length)XLSX.utils.sheet_add_json(detailSheet,report.rows,{origin:"A9",skipHeader:true});
  const totalRowIndex=8+report.rows.length;
  XLSX.utils.sheet_add_aoa(detailSheet,[["TOTAL PERIOD HOURS","","","","","","","","","","",Number(report.totalHours.toFixed(2)),"",""]],{origin:"A"+(9+report.rows.length)});
  detailSheet["!merges"]=[...(detailSheet["!merges"]||[]),
   {s:{r:totalRowIndex,c:0},e:{r:totalRowIndex,c:10}},
   {s:{r:totalRowIndex,c:11},e:{r:totalRowIndex,c:13}}
  ];
  detailSheet["!cols"]=[{wch:14},{wch:13},{wch:23},{wch:13},{wch:20},{wch:15},{wch:14},{wch:14},{wch:14},{wch:17},{wch:14},{wch:18},{wch:17},{wch:32}];
  XLSX.utils.book_append_sheet(wb,detailSheet,"Daily Time Log");
  const filename="ShiftLog-"+report.from+"-to-"+report.to+"-full-report.xlsx";
  if(Capacitor.isNativePlatform()){
   const base64=XLSX.write(wb,{bookType:"xlsx",type:"base64"});
   const saved=await saveGeneratedFile(filename,"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",base64);
   showExportSuccess("Excel saved successfully",saved.fileName,"Saved in Downloads / ShiftLog.");
  }else{
   XLSX.writeFile(wb,filename);
   showExportSuccess("Excel download started",filename,"Your browser has started the download.");
  }
  setExportOpen(false);
  }catch(error){
   const message=error instanceof Error?error.message:"Unknown error";
   showExportError(message.toLowerCase().includes("cancel")?"Excel export cancelled":"Excel export failed",message||"Your saved work records have not changed.");
  }
 };
 const exportPdf=async()=>{
  await showExportLoading("Preparing PDF report");
  try{
   const report=buildExportData(exportFormat);
  const doc=new jsPDF({orientation:"landscape",format:"a4"});
  doc.setFont("helvetica","bold");
  doc.setFontSize(19);
  doc.text("SHIFTLOG — FULL PERIOD TIME REPORT",12,15);
  doc.setFont("helvetica","normal");
  doc.setFontSize(9);
  doc.text("User Name: "+(data.settings.userName||"Not set"),12,22);
  doc.text("Report Period: "+dateLabel(report.from)+" — "+dateLabel(report.to),12,28);
  doc.text("Time Format: "+(exportFormat==="12"?"12-hour (AM/PM)":"24-hour"),12,34);
  doc.text("Generated: "+new Date().toLocaleString("en-GB"),12,40);
  autoTable(doc,{
   startY:45,
   head:[["PERIOD SUMMARY","DAYS","HOURS"]],
   body:[
    ["Calendar Days",String(report.calendarDays),""],
    ["Work Days",String(report.workDayCount),""],
    ["Off Days",String(report.offDayCount),""],
    ["Holidays",String(report.holidayCount),""],
    ["No Entry Days",String(report.noEntryCount),""],
    ["Recorded Shifts",String(report.shiftCount),""],
    ["Shift Hours","",report.shiftHours.toFixed(2)],
    ["Extra Hours","",report.extraHours.toFixed(2)],
    ["Total Working Hours","",report.totalHours.toFixed(2)],
    ["Standard Hours","",report.standardHours.toFixed(2)],
    ["Overtime Hours","",report.overtimeHours.toFixed(2)],
    ["Average Hours / Work Day","",report.averageHours.toFixed(2)]
   ],
   theme:"grid",styles:{fontSize:8,cellPadding:2.2},
   headStyles:{fillColor:[33,105,145],textColor:255},
   margin:{left:12,right:12}
  });
  let y=(doc as jsPDF&{lastAutoTable?:{finalY:number}}).lastAutoTable?.finalY||110;
  if(report.branchRows.length){
   autoTable(doc,{
    startY:y+6,
    head:[["BRANCH SUMMARY","SHIFTS","STANDARD H","SHIFT H","EXTRA H","TOTAL H"]],
    body:report.branchRows.map(b=>[b.Branch,b.Shifts,b["Standard Hours"].toFixed(2),b["Shift Hours"].toFixed(2),b["Extra Hours"].toFixed(2),b["Total Hours"].toFixed(2)]),
    theme:"grid",styles:{fontSize:7.5,cellPadding:2},
    headStyles:{fillColor:[38,116,96],textColor:255},
    margin:{left:12,right:12}
   });
   y=(doc as jsPDF&{lastAutoTable?:{finalY:number}}).lastAutoTable?.finalY||y;
  }
  autoTable(doc,{
   startY:y+8,
   head:[["Date","Day","User Name","Status","Branch","Shift","Start","End","Shift H","Overlap","Extra H","Daily Total","Daily OT","Notes"]],
   body:report.rows.map(r=>[
    r.Date,r.Day,r["User Name"],r.Status,r.Branch,r.Shift,r.Start,r.End,
    r["Shift Hours"]===""?"":Number(r["Shift Hours"]).toFixed(2),
    r["Overlap Deducted"]===""?"":Number(r["Overlap Deducted"]).toFixed(2),
    r["Extra Hours"]===""?"":Number(r["Extra Hours"]).toFixed(2),
    r["Daily Total Hours"]===""?"":Number(r["Daily Total Hours"]).toFixed(2),
    r["Daily Overtime"]===""?"":Number(r["Daily Overtime"]).toFixed(2),r.Notes
   ]),
   theme:"grid",
   styles:{fontSize:6.3,cellPadding:1.7,overflow:"linebreak",valign:"middle"},
   headStyles:{fillColor:[38,116,160],textColor:255,fontSize:6.4},
   alternateRowStyles:{fillColor:[240,245,249]},
   columnStyles:{
    0:{cellWidth:15},1:{cellWidth:14},2:{cellWidth:24},3:{cellWidth:12},
    4:{cellWidth:20},5:{cellWidth:15},6:{cellWidth:13},7:{cellWidth:13},
    8:{cellWidth:12},9:{cellWidth:12},10:{cellWidth:12},11:{cellWidth:16},12:{cellWidth:13},13:{cellWidth:"auto"}
   },
   margin:{left:8,right:8,top:10,bottom:12},
   didDrawPage:()=>{
    doc.setFontSize(7);
    doc.setTextColor(110);
    doc.text("ShiftLog · Created by Madhuranga Yasanath",8,doc.internal.pageSize.getHeight()-5);
    doc.text("Page "+doc.getNumberOfPages(),doc.internal.pageSize.getWidth()-22,doc.internal.pageSize.getHeight()-5);
   }
  });
  const finalTableY=(doc as jsPDF&{lastAutoTable?:{finalY:number}}).lastAutoTable?.finalY||45;
  autoTable(doc,{
   startY:finalTableY+8,
   head:[["FINAL PERIOD TOTAL","HOURS"]],
   body:[
    ["Total Working Hours",report.totalHours.toFixed(2)],
    ["Recorded Work Days",String(report.workDayCount)],
    ["Recorded Shifts",String(report.shiftCount)],
    ["Average Hours / Work Day",report.averageHours.toFixed(2)]
   ],
   theme:"grid",styles:{fontSize:9,cellPadding:3},
   headStyles:{fillColor:[33,105,145],textColor:255},
   margin:{left:12,right:12},
   didDrawPage:()=>{
    doc.setFontSize(7);
    doc.setTextColor(110);
    doc.text("ShiftLog · Created by Madhuranga Yasanath",8,doc.internal.pageSize.getHeight()-5);
    doc.text("Page "+doc.getNumberOfPages(),doc.internal.pageSize.getWidth()-22,doc.internal.pageSize.getHeight()-5);
   }
  });
  const filename="ShiftLog-"+report.from+"-to-"+report.to+"-full-report.pdf";
  if(Capacitor.isNativePlatform()){
   const dataUri=doc.output("datauristring");
   const base64=dataUri.slice(dataUri.indexOf(",")+1);
   if(!base64)throw new Error("The PDF could not be encoded for Android sharing.");
   const saved=await saveGeneratedFile(filename,"application/pdf",base64);
   showExportSuccess("PDF saved successfully",saved.fileName,"Saved in Downloads / ShiftLog.");
  }else{
   doc.save(filename);
   showExportSuccess("PDF download started",filename,"Your browser has started the download.");
  }
  setExportOpen(false);
  }catch(error){
   const message=error instanceof Error?error.message:"Unknown error";
   showExportError(message.toLowerCase().includes("cancel")?"PDF export cancelled":"PDF export failed",message||"Your saved work records have not changed.");
  }
 };
 

 const teamReportExportRows=visibleTeamRows.flatMap(row=>row.history.map(day=>({
  Name:row.coworker.name,Date:dateLabel(day.date,{day:"2-digit",month:"2-digit",year:"numeric"}),
  Status:day.status,Shifts:day.shifts.join(", "),
  "Hours":Number((day.minutes/60).toFixed(2)),
  "Recorded with":day.status==="Off"?"Marked off":day.withMe&&day.otherShift?"Both":day.withMe?"With me":"Other shift"
 })));
 const exportTeamExcel=async()=>{
  await showExportLoading("Preparing team Excel report");
  try{
   const summary=visibleTeamRows.map(row=>({Coworker:row.coworker.name,"Work days":row.workedDays,"Off days":row.offDays,"With me days":row.withMeDays,"Other shift days":row.otherShiftDays,"Shift assignments":row.shiftCount,"Total hours":Number((row.totalMinutes/60).toFixed(2))}));
   const wb=XLSX.utils.book_new();
   const summarySheet=XLSX.utils.aoa_to_sheet([["SHIFTLOG — TEAM ATTENDANCE REPORT"],["Period",dateLabel(reportStartDate)+" — "+dateLabel(reportEndDate)],["Scope",selectedTeamCoworkerId==="all"?"All coworkers":visibleTeamRows[0]?.coworker.name||"Selected coworker"],["Note","Hours use each coworker's branch shift schedule. Full Day totals all configured shifts for that branch; extra hours are not added."],[],["Coworker","Work days","Off days","With me days","Other shift days","Shift assignments","Total hours"],...summary.map(row=>[row.Coworker,row["Work days"],row["Off days"],row["With me days"],row["Other shift days"],row["Shift assignments"],row["Total hours"]])]);
   summarySheet["!cols"]=[{wch:26},{wch:14},{wch:14},{wch:16},{wch:18},{wch:20},{wch:15}];
   XLSX.utils.book_append_sheet(wb,summarySheet,"Team Summary");
   const detailSheet=XLSX.utils.aoa_to_sheet([["COWORKER DAY-BY-DAY LOG"],["Period",dateLabel(reportStartDate)+" — "+dateLabel(reportEndDate)],[],["Coworker","Date","Status","Branch / Shift","Hours","Recorded with"]]);
   if(teamReportExportRows.length)XLSX.utils.sheet_add_json(detailSheet,teamReportExportRows,{origin:"A5",skipHeader:true});
   detailSheet["!cols"]=[{wch:25},{wch:15},{wch:12},{wch:32},{wch:12},{wch:17}];
   XLSX.utils.book_append_sheet(wb,detailSheet,"Daily Team Log");
   const scope=selectedTeamCoworkerId==="all"?"all-coworkers":(visibleTeamRows[0]?.coworker.name||"coworker").trim().replace(/[^a-z0-9-]+/gi,"-").toLowerCase();
   const filename="ShiftLog-team-"+scope+"-"+reportStartDate+"-to-"+reportEndDate+".xlsx";
   if(Capacitor.isNativePlatform()){
    const base64=XLSX.write(wb,{bookType:"xlsx",type:"base64"});
    const saved=await saveGeneratedFile(filename,"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",base64);
    showExportSuccess("Team Excel saved",saved.fileName,"Saved in Downloads / ShiftLog.");
   }else{XLSX.writeFile(wb,filename);showExportSuccess("Team Excel download started",filename,"Your browser has started the download.");}
  }catch(error){const message=error instanceof Error?error.message:"Could not export the team report.";showExportError("Team Excel export failed",message);}
 };
 const exportTeamPdf=async()=>{
  await showExportLoading("Preparing team PDF report");
  try{
   const doc=new jsPDF({orientation:"landscape",format:"a4"});
   const scope=selectedTeamCoworkerId==="all"?"All coworkers":visibleTeamRows[0]?.coworker.name||"Selected coworker";
   doc.setFont("helvetica","bold");doc.setFontSize(18);doc.text("SHIFTLOG — TEAM ATTENDANCE REPORT",12,15);
   doc.setFont("helvetica","normal");doc.setFontSize(9);doc.text("Scope: "+scope,12,22);doc.text("Period: "+dateLabel(reportStartDate)+" — "+dateLabel(reportEndDate),12,28);doc.text("Hours use each coworker branch shift schedule. Full Day totals all configured branch shifts; extra hours are not added.",12,34);
   autoTable(doc,{startY:40,head:[["COWORKER","WORK DAYS","OFF DAYS","WITH ME","OTHER SHIFT","SHIFTS","TOTAL HOURS"]],body:visibleTeamRows.map(row=>[row.coworker.name,row.workedDays,row.offDays,row.withMeDays,row.otherShiftDays,row.shiftCount,hoursLabel(row.totalMinutes)]),theme:"grid",styles:{fontSize:8,cellPadding:2.4},headStyles:{fillColor:[33,105,145],textColor:255},margin:{left:12,right:12}});
   const y=(doc as jsPDF&{lastAutoTable?:{finalY:number}}).lastAutoTable?.finalY||45;
   if(teamReportExportRows.length)autoTable(doc,{startY:y+7,head:[["COWORKER","DATE","STATUS","BRANCH / SHIFT","HOURS","RECORDED WITH"]],body:teamReportExportRows.map(row=>[row.Name,row.Date,row.Status,row.Shifts||"—",row.Hours.toFixed(2),row["Recorded with"]]),theme:"grid",styles:{fontSize:7.5,cellPadding:2,overflow:"linebreak"},headStyles:{fillColor:[38,116,96],textColor:255},margin:{left:12,right:12}});
   const filename="ShiftLog-team-"+(selectedTeamCoworkerId==="all"?"all-coworkers":"selected-coworker")+"-"+reportStartDate+"-to-"+reportEndDate+".pdf";
   if(Capacitor.isNativePlatform()){
    const dataUri=doc.output("datauristring"),base64=dataUri.slice(dataUri.indexOf(",")+1);
    if(!base64)throw new Error("The team PDF could not be encoded.");
    const saved=await saveGeneratedFile(filename,"application/pdf",base64);
    showExportSuccess("Team PDF saved",saved.fileName,"Saved in Downloads / ShiftLog.");
   }else{doc.save(filename);showExportSuccess("Team PDF download started",filename,"Your browser has started the download.");}
  }catch(error){const message=error instanceof Error?error.message:"Could not export the team report.";showExportError("Team PDF export failed",message);}
 };

 const cells=useMemo(()=>{
  const first=monthFirst(month),offset=(first.getDay()-(data.settings.weekStartsOn==="sunday"?0:1)+7)%7,count=new Date(month.getFullYear(),month.getMonth()+1,0).getDate();
  return [...Array(offset).fill(null),...Array.from({length:count},(_,i)=>i+1)];
 },[month,data.settings.weekStartsOn]);
 const calendarWeekdays=data.settings.weekStartsOn==="sunday"?weekdayNamesSunday:weekdayNamesMonday;
 const branchHours=data.branches.map(b=>({name:b.name,hours:reportRecords.reduce((total,r)=>{const branchEntries=shiftEntries(r).filter(s=>s.branchId===b.id);return total+coveredShiftMinutes(branchEntries)+(r.branchId===b.id?r.extraMinutes:0);},0)/60}));
 const dailyChart=reportRecords.filter(r=>r.type==="work").map(r=>({day:new Date(r.date+"T12:00:00").toLocaleDateString("en-GB",{day:"numeric",month:"short"}),hours:Number((minutes(r)/60).toFixed(2))}));
 const reportTableRows:{date:string;record:DayRecord|null;shift:WorkShiftEntry|null;index:number}[]=[];
 for(const day of reportDayRows){
  const record=day.record;
  if(record?.type==="work"){
   const entries=shiftEntries(record);
   if(entries.length)entries.forEach((shift,index)=>reportTableRows.push({date:day.date,record,shift,index}));
   else reportTableRows.push({date:day.date,record,shift:null,index:0});
  }else reportTableRows.push({date:day.date,record,shift:null,index:0});
 }

 return <main className="app-shell">
  <div className="statusbar-guard" aria-hidden="true"/>
  <header className="topbar"><div className="brand"><div className="brand-icon"><img src="./icon.svg" alt="" /></div><div className="brand-copy"><strong>ShiftLog</strong><span className="brand-subtitle">WORK TIME TRACKER{data.settings.userName.trim()?` · ${data.settings.userName}`:""}</span></div></div><div className="top-date"><b>{now.toLocaleTimeString([],{hour:"2-digit",minute:"2-digit",second:data.settings.showSeconds?"2-digit":undefined,hour12:data.settings.timeFormat==="12"})}</b><span>{now.toLocaleDateString("en-GB",{weekday:"short",day:"numeric",month:"short",year:"numeric"})}</span></div></header>
  {notice&&<div className="notice" role="status"><span>{notice}</span><button onClick={()=>setNotice("")} aria-label="Dismiss"><X size={16}/></button></div>}
  {exportFeedback&&<div className={`export-feedback ${exportFeedback.status}`} role="status" aria-live="polite">
   <div className={`export-feedback-art ${exportFeedback.status}`} aria-hidden="true">
    <div className="export-feedback-orbit"/>
    <div className="export-feedback-document"><FileText size={25}/></div>
    {exportFeedback.status==="loading"&&<span className="export-feedback-spinner"/>}
    {exportFeedback.status==="success"&&<span className="export-feedback-check"><Check size={16}/></span>}
    {exportFeedback.status==="error"&&<span className="export-feedback-error-mark">!</span>}
   </div>
   <div className="export-feedback-copy">
    <strong>{exportFeedback.title}</strong>
    <span>{exportFeedback.message}</span>
    {exportFeedback.fileName&&<small>{exportFeedback.fileName}</small>}
    {exportFeedback.status==="success"&&<small className="export-feedback-hint">Tap × to close this message.</small>}
   </div>
   {exportFeedback.status!=="loading"&&<button className="export-feedback-close" onClick={()=>setExportFeedback(null)} aria-label="Close export message"><X size={17}/></button>}
  </div>}
  <section className="page-content page-enter" key={page}>
  {page==="calendar"&&<section>
   <div className="section-heading"><div><p className="eyebrow">YOUR SCHEDULE</p><h1>Calendar</h1><p className="muted">Select a date to add or edit a work record.</p></div><button className="icon-btn" onClick={()=>openDay(today())} aria-label="Add today's record"><Plus/></button></div>
   <div className="clock-card"><div><span className="eyebrow">LOCAL TIME</span><div className="live-time">{now.toLocaleTimeString([],{hour:"2-digit",minute:"2-digit",second:data.settings.showSeconds?"2-digit":undefined,hour12:data.settings.timeFormat==="12"})}</div><span className="muted">{now.toLocaleDateString("en-GB",{weekday:"long",day:"numeric",month:"long"})}</span></div><div className="clock-art"><AlarmClock size={48}/></div></div>
   <div className="calendar-card"><div className="month-heading"><button className="icon-btn small" onClick={()=>setMonth(new Date(month.getFullYear(),month.getMonth()-1,1))}><ChevronLeft/></button><h2>{month.toLocaleDateString("en-GB",{month:"long",year:"numeric"})}</h2><button className="icon-btn small" onClick={()=>setMonth(new Date(month.getFullYear(),month.getMonth()+1,1))}><ChevronRight/></button></div>
    <div className="calendar-grid weekdays">{calendarWeekdays.map(w=><span key={w}>{w}</span>)}</div><div className="calendar-grid">{cells.map((day,i)=>{if(!day)return <div key={"empty"+i} className="calendar-empty"/>;const date=month.getFullYear()+"-"+String(month.getMonth()+1).padStart(2,"0")+"-"+String(day).padStart(2,"0");const r=recordsMap.get(date);const regularOff=!r&&data.settings.offWeekdays.includes(new Date(date+"T12:00:00").getDay());const branchIds=r?.type==="work"?Array.from(new Set(shiftEntries(r).map(s=>s.branchId).filter(Boolean))):[];const branchLabels=branchIds.map(id=>data.branches.find(b=>b.id===id)?.name||"").filter(Boolean);return <button key={date} className={"day-cell "+(r?.type||(regularOff?"off":""))+" "+(selectedDate===date?"selected ":"")+(date===today()?"today":"")} onClick={()=>openDay(date)} title={branchLabels.length?branchLabels.join(" · "):undefined} aria-label={date+(branchLabels.length?", branches: "+branchLabels.join(", "):"")}><span className="day-number">{day}</span>{branchIds.length>0?<span className="branch-dots">{branchIds.slice(0,4).map(id=><i key={id} style={{backgroundColor:branchHue(id)}}/>)}{branchIds.length>4&&<small>+{branchIds.length-4}</small>}</span>:(r||regularOff)&&<i className="day-status-dot"/>}</button>;})}</div>
    <div className="legend"><span><i className="dot work-dot"/>Work</span><span><i className="dot off-dot"/>Off</span><span><i className="dot holiday-dot"/>Holiday</span><span><i className="dot empty-dot"/>No entry</span></div>
    {data.branches.length>0&&<div className="branch-key"><span className="branch-key-title">Branch dots</span>{data.branches.map(b=><span className="branch-key-item" key={b.id}><i style={{backgroundColor:branchHue(b.id)}}/><small>{b.name.toLowerCase()}</small></span>)}</div>}
   </div>
   <div className="detail-card" key={selectedDate} ref={detailCardRef}><div className="detail-title"><div><span className="eyebrow">SELECTED DAY</span><h2>{dateLabel(selectedDate,{weekday:"long",day:"numeric",month:"long",year:"numeric"})}</h2></div><button className="btn btn-secondary" onClick={()=>recordsMap.has(selectedDate)?editDay(selectedDate):openDay(selectedDate)}><Pencil size={15}/>{recordsMap.has(selectedDate)?"Edit":"Add record"}</button></div>
    {selectedRecord?<div className="record-summary"><span className={"status-pill "+selectedRecord.type}>{selectedRecord.type==="work"?"Work day":selectedRecord.type==="off"?"Off day":"Holiday"}</span>{selectedRecord.type==="work"&&<><div className="record-grid">{shiftEntries(selectedRecord).map((s,index)=>{const b=branchOf(s.branchId);const template=b?.shifts.find(x=>x.id===s.shiftId);return <div key={index}><span>Shift {index+1}</span><b>{b?.name||"—"} · {template?.name||"—"}</b><small>{formatTime(s.startTime,data.settings.timeFormat)} – {formatTime(s.endTime,data.settings.timeFormat)} · {hoursLabel(durationMinutes(s.startTime,s.endTime))}</small>{coworkerNames(s.coworkerIds).length>0&&<small className="coworker-assignment">With {coworkerNames(s.coworkerIds).join(", ")}</small>}</div>;})}<div><span>Total hours</span><b className="green">{hoursLabel(minutes(selectedRecord))}</b></div>{overlappingShiftMinutes(shiftEntries(selectedRecord))>0&&<div><span>Overlap deducted</span><b className="green">−{hoursLabel(overlappingShiftMinutes(shiftEntries(selectedRecord)))}</b></div>}<div><span>Extra hours</span><b>{hoursLabel(selectedRecord.extraMinutes)}</b></div><div><span>Overtime</span><b>{hoursLabel(overtime(selectedRecord))}</b></div></div></>}{(selectedRecord.coworkerOffIds||[]).length>0&&<div className="coworker-off-summary"><div className="coworker-off-heading"><div><b>Coworkers OFF</b><small>Marked as off on this date.</small></div><CalendarDays size={17}/></div><div className="coworker-off-summary-list">{(selectedRecord.coworkerOffIds||[]).map(id=>({id,name:coworkerNames([id])[0]})).filter(person=>person.name).map(person=><div className="coworker-off-summary-row" key={person.id}><b>{person.name}</b><span className="team-status off">OFF</span></div>)}</div></div>}{(selectedRecord.otherShiftCoworkers||[]).length>0&&<div className="other-shift-summary"><span>{selectedRecord.type==="off"?"People working while you're off":selectedRecord.type==="holiday"?"People working on this day":"Other shift team"}</span>{selectedRecord.otherShiftCoworkers!.map((person,index)=><div className="other-shift-person" key={index}><b className="other-shift-person-name">{coworkerNames([person.coworkerId])[0]||"Unknown"}</b><span className="other-shift-person-shift">{[branchOf(person.branchId)?.name,person.fullDay?"Full Day":person.shiftName||"Shift not set"].filter(Boolean).join(" · ")}</span><span className="other-shift-person-hours">{hoursLabel(person.fullDay?fullDayMinutes(branchOf(person.branchId)):durationMinutes(branchOf(person.branchId)?.shifts.find(item=>item.id===person.shiftId)?.startTime,branchOf(person.branchId)?.shifts.find(item=>item.id===person.shiftId)?.endTime))}</span></div>)}</div>}{selectedRecord.note&&<p className="note-text">{selectedRecord.note}</p>}</div>:<div className="empty-state"><CalendarDays size={28}/><p>No record for this date yet.</p><button className="text-button" onClick={()=>openDay(selectedDate)}>Add details</button></div>}
   </div>
  </section>}

  {page==="reports"&&<section>
   <div className="section-heading"><div><p className="eyebrow">YOUR WORK ANALYTICS</p><h1>Reports</h1><p className="muted">Choose a date range to view and export every day in that period.</p></div><button className="icon-btn" onClick={()=>reportMode==="personal"?setExportOpen(true):void exportTeamExcel()} aria-label={reportMode==="personal"?"Export personal report":"Export team report"} disabled={!validReportRange||(reportMode==="team"&&!visibleTeamRows.length)}><Download/></button></div>
   <div className="report-mode-tabs" role="tablist" aria-label="Report type"><button type="button" role="tab" aria-selected={reportMode==="personal"} className={reportMode==="personal"?"active":""} onClick={()=>setReportMode("personal")}><UserRound size={15}/>My Report</button><button type="button" role="tab" aria-selected={reportMode==="team"} className={reportMode==="team"?"active":""} onClick={()=>setReportMode("team")}><Users size={15}/>Team Reports</button></div>
   <div className="report-range-card">
    <div className="report-range-fields">
     <label className="field-label">From date<input type="date" value={reportStartDate} onChange={e=>setReportStartDate(e.target.value)}/></label>
     <label className="field-label">To date<input type="date" value={reportEndDate} onChange={e=>setReportEndDate(e.target.value)}/></label>
    </div>
    {validReportRange?<p className="muted range-caption">Showing {dateLabel(reportStartDate)} – {dateLabel(reportEndDate)} · {reportDayRows.length} calendar days</p>:<p className="range-error">Please choose a valid date range. The start date must be before or equal to the end date.</p>}
   </div>
   {reportMode==="personal"&&<>
   <div className="stats-grid"><Stat icon={<CalendarDays/>} label="Work days" value={String(workDays(reportRecords))} accent="green"/><Stat icon={<CalendarDays/>} label="Off days" value={String(reportDayRows.filter(day=>day.record?.type==="off").length)} accent="pink"/><Stat icon={<CalendarDays/>} label="Holidays" value={String(reportDayRows.filter(day=>day.record?.type==="holiday").length)} accent="purple"/><Stat icon={<CalendarDays/>} label="No entries" value={String(reportDayRows.filter(day=>!day.record).length)} accent="blue"/><Stat icon={<Clock3/>} label="Total hours" value={hoursLabel(sumMinutes(reportRecords))} accent="purple"/><Stat icon={<Activity/>} label="Overtime" value={hoursLabel(sumOvertime(reportRecords))} accent="blue"/></div>
   <div className="chart-card"><div className="card-heading"><div><h3>Working hours</h3><span className="muted">All recorded work days in this date range</span></div><Activity className="subtle-icon"/></div>{dailyChart.length?<div className="chart-wrap"><ResponsiveContainer width="100%" height={220}><BarChart data={dailyChart}><CartesianGrid strokeDasharray="3 3" stroke="#262a37"/><XAxis dataKey="day" stroke="#85899a" tick={{fontSize:11}}/><YAxis stroke="#85899a" tick={{fontSize:11}}/><Tooltip contentStyle={{background:"#171a25",border:"1px solid #34394b",borderRadius:12,color:"#fff"}}/><Bar dataKey="hours" name="Hours" fill="#8b5cf6" radius={[6,6,0,0]}/></BarChart></ResponsiveContainer></div>:<div className="empty-state compact">No working-hour data for this period.</div>}</div>
   <div className="chart-card"><div className="card-heading"><div><h3>Hours by branch</h3><span className="muted">Compare recorded branches in this date range</span></div><Store className="subtle-icon"/></div>{branchHours.some(b=>b.hours>0)?<div className="chart-wrap"><ResponsiveContainer width="100%" height={190}><PieChart><Pie data={branchHours.filter(b=>b.hours>0)} dataKey="hours" nameKey="name" cx="50%" cy="50%" innerRadius={52} outerRadius={78} paddingAngle={4}>{branchHours.filter(b=>b.hours>0).map((b,i)=><Cell key={b.name} fill={["#8b5cf6","#35c995","#e85b9f","#4b9de8"][i%4]}/>)}</Pie><Tooltip contentStyle={{background:"#171a25",border:"1px solid #34394b",borderRadius:12,color:"#fff"}}/></PieChart></ResponsiveContainer><div className="branch-legend">{branchHours.map((b,i)=><span key={b.name}><i style={{background:["#8b5cf6","#35c995","#e85b9f","#4b9de8"][i%4]}}/>{b.name}<b>{b.hours.toFixed(1)}h</b></span>)}</div></div>:<div className="empty-state compact">No branch hours in this period.</div>}</div>
   <div className="chart-card"><div className="card-heading"><div><h3>Full time report</h3><span className="muted">All {reportDayRows.length} dates · including off days, holidays and no-entry dates</span></div><FileText className="subtle-icon"/></div>{reportTableRows.length?<div className="table-wrap"><table><thead><tr><th>Date</th><th>Status</th><th>Branch</th><th>Shift</th><th>Start</th><th>End</th><th>Shift hours</th><th>Overlap</th><th>Extra</th><th>Daily total</th><th>Overtime</th><th>Notes</th></tr></thead><tbody>{reportTableRows.map(({date,record:r,shift:s,index})=><tr key={date+"-"+index}><td>{dateLabel(date,{day:"numeric",month:"short",year:"numeric"})}{s&&shiftEntries(r!).length>1&&<small>Shift {index+1}</small>}</td><td>{r?.type==="work"?"Work":r?.type==="off"?"Off":r?.type==="holiday"?"Holiday":"No Entry"}</td><td>{s?branchOf(s.branchId)?.name||"—":"—"}</td><td>{s?branchOf(s.branchId)?.shifts.find(x=>x.id===s.shiftId)?.name||"—":"—"}</td><td>{s?formatTime(s.startTime,data.settings.timeFormat):"—"}</td><td>{s?formatTime(s.endTime,data.settings.timeFormat):"—"}</td><td>{s?hoursLabel(durationMinutes(s.startTime,s.endTime)):"—"}</td><td>{r?.type==="work"&&index===0&&overlappingShiftMinutes(shiftEntries(r))>0?hoursLabel(overlappingShiftMinutes(shiftEntries(r))):"—"}</td><td>{r?.type==="work"&&index===0?hoursLabel(r.extraMinutes):"—"}</td><td>{r?.type==="work"&&index===0?hoursLabel(minutes(r)):"—"}</td><td>{r?.type==="work"&&index===0?hoursLabel(overtime(r)):"—"}</td><td>{r?.note||"—"}</td></tr>)}</tbody></table></div>:<div className="empty-state compact">Choose a valid date range to see the report.</div>}</div>
   <div className="export-actions"><button className="btn btn-excel" disabled={!validReportRange} onClick={()=>setExportOpen(true)}><FileSpreadsheet size={17}/>Export Excel</button><button className="btn btn-pdf" disabled={!validReportRange} onClick={()=>setExportOpen(true)}><FileText size={17}/>Export PDF</button></div>
   </>}


   {reportMode==="team"&&<section className="team-report-view">
    <div className="team-report-intro"><div><span className="eyebrow">COWORKER ATTENDANCE</span><h2>{selectedTeamRow?selectedTeamRow.coworker.name:"All coworkers"}</h2><p className="muted">Recorded work and explicitly marked off days in the selected period.</p></div><Users className="heading-icon"/></div>
    <SelectField label="Choose report" value={selectedTeamCoworkerId} options={[{value:"all",label:"All coworkers"},...coworkerReportRows.map(row=>({value:row.coworker.id,label:row.coworker.name}))]} onChange={setSelectedTeamCoworkerId}/>
    {visibleTeamRows.length>0?<>
     <div className="stats-grid team-stats-grid">
      <Stat icon={<Users/>} label="People in view" value={String(visibleTeamRows.length)} accent="blue"/>
      <Stat icon={<CalendarDays/>} label="Work-day records" value={String(teamWorkDayTotal)} accent="green"/>
      <Stat icon={<CalendarDays/>} label="Off-day records" value={String(teamOffDayTotal)} accent="pink"/>
      <Stat icon={<Clock3/>} label="Shift assignments" value={String(teamShiftTotal)} accent="purple"/><Stat icon={<Clock3/>} label="Team hours" value={hoursLabel(teamTotalMinutes)} accent="purple"/>
     </div>
     <p className="team-report-note">Coworker hours use the selected branch shift times. Full Day totals the configured shifts for that branch, counting overlapping time once. No extra hours are added. Older assignments saved with a shift name only may need a branch selected once. Off days count only when explicitly marked.</p>
     {selectedTeamRow?<div className="chart-card team-person-detail">
      <div className="team-person-detail-heading"><div><h3>{selectedTeamRow.coworker.name}</h3><span className="muted">{selectedTeamRow.workedDays} work days · {selectedTeamRow.offDays} off days · {hoursLabel(selectedTeamRow.totalMinutes)} total</span></div><button type="button" className="text-button" onClick={()=>setSelectedTeamCoworkerId("all")}><Users size={14}/>All coworkers</button></div>
      <div className="table-wrap team-history-table"><table><thead><tr><th>Date</th><th>Status</th><th>Branch / Shift</th><th>Hours</th><th>Recorded with</th></tr></thead><tbody>{selectedTeamRow.history.map(day=><tr key={day.date}><td>{dateLabel(day.date,{day:"numeric",month:"short",year:"numeric"})}</td><td><span className={day.status==="Work"?"team-status work":"team-status off"}>{day.status}</span></td><td>{day.shifts.length?day.shifts.join(", "):"—"}</td><td>{day.minutes>0?hoursLabel(day.minutes):"—"}</td><td>{day.status==="Off"?"Marked off":day.withMe&&day.otherShift?"Both":day.withMe?"With me":"Other shift"}</td></tr>)}</tbody></table></div>
      {selectedTeamRow.history.length===0&&<div className="empty-state compact">No coworker entries for this person in the selected date range.</div>}
     </div>:<div className="chart-card">
      <div className="card-heading"><div><h3>Team summary</h3><span className="muted">Select a person to open their day-by-day report.</span></div><Users className="subtle-icon"/></div>
      <div className="table-wrap team-summary-table"><table><thead><tr><th>Coworker</th><th>With me</th><th>Other shift</th><th>Work days</th><th>Off days</th><th>Shifts</th><th>Total hours</th><th></th></tr></thead><tbody>{visibleTeamRows.map(row=><tr key={row.coworker.id}><td><b className="team-person-name">{row.coworker.name}</b></td><td>{row.withMeDays}</td><td>{row.otherShiftDays}</td><td>{row.workedDays}</td><td>{row.offDays}</td><td>{row.shiftCount}</td><td>{hoursLabel(row.totalMinutes)}</td><td><button type="button" className="text-button" onClick={()=>setSelectedTeamCoworkerId(row.coworker.id)}>View</button></td></tr>)}</tbody></table></div>
     </div>}
     <div className="export-actions"><button className="btn btn-excel" disabled={!validReportRange} onClick={()=>void exportTeamExcel()}><FileSpreadsheet size={17}/>Export team Excel</button><button className="btn btn-pdf" disabled={!validReportRange} onClick={()=>void exportTeamPdf()}><FileText size={17}/>Export team PDF</button></div>
    </>:<div className="chart-card"><div className="empty-state"><Users size={26}/><p>{data.coworkers.length?"No team entries in this date range yet.":"Add coworker names in Settings first."}</p></div></div>}
   </section>}
  </section>}

  {page==="profile"&&<section className="profile-page">
   <div className="section-heading"><div><p className="eyebrow">PERSONAL DETAILS</p><h1>Your profile</h1><p className="muted">Save your name once. It will appear on your exported work reports.</p></div><UserRound className="heading-icon"/></div>
   <div className="settings-card profile-card">
    <div className="card-heading"><div><h3>Profile name</h3><span className="muted">This device's report owner</span></div><UserRound className="subtle-icon"/></div>
    <label className="field-label">Your name<input type="text" autoComplete="name" value={profileNameDraft} onChange={e=>setProfileNameDraft(e.target.value)} onKeyDown={e=>{if(e.key==="Enter")saveProfileName();}} placeholder="Enter your name" maxLength={60}/></label>
    <button type="button" className="btn btn-primary profile-save" onClick={saveProfileName}><Check size={16}/>Save profile</button>
    {data.settings.userName.trim()&&<div className="profile-saved"><span className="profile-check"><Check size={14}/></span><div><small>Saved profile · Used in reports</small><b>{data.settings.userName}</b></div></div>}
   </div>
   <p className="helper">Your name is saved locally on this device and is included in PDF and Excel reports. Use Backup to keep a copy when changing devices.</p>
  </section>}

  {page==="configure"&&<section>
   <div className="section-heading"><div><p className="eyebrow">APP SETTINGS</p><h1>Settings</h1><p className="muted">Set up branches, shifts and calendar preferences.</p></div><Settings2 className="heading-icon"/></div>
   <div className="settings-card"><div className="card-heading"><div><h3>Time format</h3><span className="muted">Calendar and on-screen display</span></div><Clock3 className="subtle-icon"/></div><div className="radio-row"><button className={data.settings.timeFormat==="12"?"choice active":"choice"} onClick={()=>setData(p=>({...p,settings:{...p.settings,timeFormat:"12"}}))}>12-hour<small>07:00 AM</small></button><button className={data.settings.timeFormat==="24"?"choice active":"choice"} onClick={()=>setData(p=>({...p,settings:{...p.settings,timeFormat:"24"}}))}>24-hour<small>07:00</small></button></div><div className="setting-toggle-row"><div><b>Show seconds</b><small>Display live seconds on the Local Time clock.</small></div><button type="button" role="switch" aria-checked={data.settings.showSeconds} className={data.settings.showSeconds?"setting-switch active":"setting-switch"} onClick={()=>setData(p=>({...p,settings:{...p.settings,showSeconds:!p.settings.showSeconds}}))}><span/></button></div><SelectField label="Week starts on" value={data.settings.weekStartsOn} options={[{value:"monday",label:"Monday"},{value:"sunday",label:"Sunday"}]} onChange={value=>setData(p=>({...p,settings:{...p.settings,weekStartsOn:value as "monday"|"sunday"}}))}/></div>
   <div className="settings-card"><div className="card-heading"><div><h3>Regular off days</h3><span className="muted">Select your recurring weekly days off.</span></div><CalendarDays className="subtle-icon"/></div><div className="offdays-grid">{[{label:"Sun",value:0},{label:"Mon",value:1},{label:"Tue",value:2},{label:"Wed",value:3},{label:"Thu",value:4},{label:"Fri",value:5},{label:"Sat",value:6}].map(d=><button key={d.value} className={data.settings.offWeekdays.includes(d.value)?"weekday-choice active":"weekday-choice"} onClick={()=>setData(p=>({...p,settings:{...p.settings,offWeekdays:p.settings.offWeekdays.includes(d.value)?p.settings.offWeekdays.filter(x=>x!==d.value):[...p.settings.offWeekdays,d.value].sort()}}))}>{d.label}</button>)}</div></div>
   <div className="settings-card coworker-settings-card"><div className="card-heading"><div><h3>Coworkers</h3><span className="muted">Save people here, then select them for each shift.</span></div><Users className="subtle-icon"/></div>
    <div className="coworker-add-row"><input type="text" value={coworkerNameDraft} maxLength={60} placeholder="Coworker name" onChange={e=>setCoworkerNameDraft(e.target.value)} onKeyDown={e=>{if(e.key==="Enter")addCoworker();}}/><button className="btn btn-primary" onClick={addCoworker} disabled={!coworkerNameDraft.trim()}><Plus size={15}/>Add</button></div>
    {data.coworkers.length>0?<div className="coworker-list">{data.coworkers.map(person=><div className="coworker-list-item" key={person.id}>{editingCoworkerId===person.id?<><input className="coworker-edit-input" type="text" autoFocus value={coworkerEditNameDraft} maxLength={60} onChange={e=>setCoworkerEditNameDraft(e.target.value)} onKeyDown={e=>{if(e.key==="Enter")saveCoworkerEdit();if(e.key==="Escape")cancelEditCoworker();}} aria-label="Edit coworker name"/><div className="coworker-list-actions"><button className="icon-btn small" onClick={saveCoworkerEdit} aria-label="Save coworker name"><Check size={15}/></button><button className="icon-btn small" onClick={cancelEditCoworker} aria-label="Cancel name edit"><X size={15}/></button></div></>:<><span><Users size={15}/>{person.name}</span><div className="coworker-list-actions"><button className="icon-btn small" onClick={()=>startEditCoworker(person)} aria-label={"Edit "+person.name}><Pencil size={15}/></button><button className="icon-btn small danger" onClick={()=>removeCoworker(person.id)} aria-label={"Remove "+person.name}><Trash2 size={15}/></button></div></>}</div>)}</div>:<p className="muted coworker-empty">No coworkers saved yet.</p>}
    <p className="helper"><ShieldCheck size={15}/> Coworker records are included in JSON backups and shown in separate Team Reports. Personal reports remain private to your own work.</p>
   </div>
   <div className="section-subheading"><div><h2>Branches & shifts</h2><p className="muted">Each branch has its own standard hours and shift times.</p></div><button className="btn btn-primary" onClick={()=>setBranchDraft({id:newId(),name:"",standardHours:8,shifts:[{id:newId(),name:"1st",startTime:"",endTime:""},{id:newId(),name:"Middle",startTime:"",endTime:""},{id:newId(),name:"2nd",startTime:"",endTime:""}]})}><Plus size={16}/>Add branch</button></div>
   {data.branches.map(b=><div className="branch-card" key={b.id}><div className="branch-top"><div className="branch-icon"><Store/></div><div className="branch-info"><h3>{b.name}</h3><span>{b.standardHours} standard hours · {b.shifts.length} shift templates</span></div><button className="icon-btn small" onClick={()=>setBranchDraft({...b,shifts:b.shifts.map(s=>({...s}))})}><Pencil size={17}/></button><button className="icon-btn small danger" onClick={()=>removeBranch(b.id)}><Trash2 size={17}/></button></div><div className="shift-list">{b.shifts.map(s=><span key={s.id}>{s.name}<small>{s.startTime&&s.endTime?formatTime(s.startTime,data.settings.timeFormat)+" – "+formatTime(s.endTime,data.settings.timeFormat):"Set times"}</small></span>)}</div></div>)}
   <p className="helper"><ShieldCheck size={15}/> Saved days keep their original standard-hours value when templates change.</p>
  </section>}

  {page==="backup"&&<section>
   <div className="section-heading"><div><p className="eyebrow">YOUR DATA, YOUR CONTROL</p><h1>Backup & Restore</h1><p className="muted">Export your app data as JSON or restore a previous backup.</p></div><FileJson className="heading-icon"/></div>
   <div className="backup-card"><div className="backup-illustration"><CloudUpload size={34}/></div><h2>Save a backup</h2><p className="muted">Create a complete backup with your profile, branches, shift templates, coworkers and every saved day assignment.</p><button className="btn btn-primary wide" onClick={makeBackup}><Download size={17}/>Export JSON backup</button><div className="tip"><CloudUpload size={16}/><span>On Android, choose Google Drive in the share panel to save your JSON backup to Drive.</span></div></div>
   <div className="backup-card"><div className="backup-illustration blue"><Upload size={34}/></div><h2>Restore a backup</h2><p className="muted">Choose a ShiftLog JSON file from your phone or a connected file provider such as Google Drive.</p><button className="btn btn-secondary wide" onClick={()=>fileRef.current?.click()}><Upload size={17}/>Select JSON file</button><input ref={fileRef} hidden type="file" accept=".json,application/json" onChange={e=>readBackup(e.target.files?.[0])}/><div className="tip warning"><ShieldCheck size={16}/><span>Restoring replaces current app data. Export a backup first if you need to keep existing records.</span></div></div>
   <div className="data-summary"><span>Saved work records<b>{data.records.filter(r=>r.type==="work").length}</b></span><span>Branches<b>{data.branches.length}</b></span><span>Storage<b>On this device</b></span></div>
   <div className="backup-card update-card"><div className="backup-illustration"><Download size={34}/></div><h2>App updates</h2><p className="muted">ShiftLog checks GitHub for the newest signed Android release. Download and verify it, then approve the Android installer.</p>
    <div className="update-version-grid"><div><small>Installed version</small><strong>{APP_VERSION==="0.0.0"?"Development build":"v"+APP_VERSION}</strong></div>{availableUpdate&&<div><small>Latest release</small><strong>{availableUpdate.tagName}</strong></div>}</div>
    {updateStatus==="checking"&&<p className="update-message">Checking for the latest release…</p>}
    {availableUpdate&&<div className="update-details"><strong>{availableUpdate.name||availableUpdate.tagName}</strong><span>{availableUpdate.tagName} · {formatBytes(availableUpdate.assetSize)}</span><small>Published {availableUpdate.publishedAt?new Date(availableUpdate.publishedAt).toLocaleDateString():"—"}</small></div>}
    {updateStatus==="available"&&<p className="update-message update-ok">A newer version is ready: {availableUpdate?.tagName}. Your saved records stay on this device during a normal update.</p>}
    {updateStatus==="upToDate"&&<p className="update-message update-ok">This device is up to date ({APP_VERSION}).</p>}
    {updateStatus==="downloading"&&<div className="update-progress"><div className="update-progress-label"><span>Downloading {availableUpdate?.tagName||"APK"}</span><b>{updateProgress}%</b></div><div className="update-progress-track"><span style={{width:updateProgress+"%"}}/></div></div>}
    {updateStatus==="downloaded"&&<p className="update-message update-ok">Download and SHA-256 verification complete. Install as an update; do not uninstall the app. Android should keep its existing local data.</p>}
    {updateStatus==="error"&&<p className="update-message update-error">{updateError}</p>}
    <button className="btn btn-secondary wide" onClick={handleUpdateAction} disabled={updateStatus==="checking"||updateStatus==="downloading"}><Download size={17}/>{updateStatus==="checking"?"Checking…":updateStatus==="available"?"Download "+availableUpdate?.tagName:updateStatus==="downloading"?"Downloading…":updateStatus==="downloaded"?"Install update":updateStatus==="upToDate"?"Check again":"Check for updates"}</button>
    <p className="update-storage-note">Updates use the same ShiftLog app identity and stable signing key. No app-data reset or uninstall is part of the update process.</p>
   </div>
   <p className="helper">ShiftLog stores data locally on this device. JSON backups are manual files, not automatic cloud sync. Keep an up-to-date copy in Google Drive.</p>
  </section>}
  </section>

  <nav className="bottom-nav" aria-label="Main navigation"><Nav active={page==="calendar"} label="Calendar" icon={<CalendarDays/>} onClick={()=>setPage("calendar")}/><Nav active={page==="reports"} label="Reports" icon={<Activity/>} onClick={()=>setPage("reports")}/><Nav active={page==="profile"} label="Profile" icon={<UserRound/>} onClick={()=>setPage("profile")}/><Nav active={page==="configure"} label="Settings" icon={<Settings2/>} onClick={()=>setPage("configure")}/><Nav active={page==="backup"} label="Backup" icon={<FileJson/>} onClick={()=>setPage("backup")}/></nav>
  <footer>ShiftLog <span>·</span> Created by Madhuranga Yasanath <span>·</span> v{APP_VERSION==="0.0.0"?"0.1.0":APP_VERSION}</footer>

  {editing&&draft&&<div className="modal-backdrop calendar-entry-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setEditing(false);}}><div className="modal-panel calendar-entry-panel"><div className="modal-header"><div><p className="eyebrow">CALENDAR ENTRY</p><h2>{dateLabel(draft.date,{weekday:"long",day:"numeric",month:"long",year:"numeric"})}</h2></div><button className="icon-btn" onClick={()=>setEditing(false)}><X/></button></div>
   <SelectField label="Day type" value={draft.type} options={[{value:"work",label:"Work day",description:"Record working hours"},{value:"off",label:"Off day",description:"Weekly or personal day off"},{value:"holiday",label:"Holiday",description:"Public or personal holiday"}]} onChange={value=>setDraft({...draft,type:value as DayType,additionalShifts:value==="work"?(draft.additionalShifts||[]):[]})}/>
   {draft.type==="work"&&<>
    <div className="radio-row shift-mode-row">
     <button className={(draft.additionalShifts||[]).length===0?"choice active":"choice"} onClick={()=>setDraft({...draft,additionalShifts:[]})}>Single Shift<small>One shift today</small></button>
     <button className={(draft.additionalShifts||[]).length>0?"choice active":"choice"} onClick={()=>{if(!(draft.additionalShifts||[]).length)addAnotherShift();}}>Double Shift / Full Day<small>Two or more shifts</small></button>
    </div>
    <div className="shift-segment-card">
     <div className="shift-editor-heading"><h3>Shift 1</h3><span className="muted">Main shift</span></div>
     <SelectField label="Branch" value={draft.branchId||""} placeholder="Choose a branch" options={data.branches.map(b=>({value:b.id,label:b.name,description:b.standardHours+" standard hours"}))} onChange={changeBranch}/>
     <SelectField label="Shift" value={draft.shiftId||""} placeholder="Choose a shift" options={(branchOf(draft.branchId)?.shifts||[]).map(s=>({value:s.id,label:s.name,description:s.startTime+" – "+s.endTime}))} onChange={changeShift}/>
     <div className="form-grid"><label className="field-label">Start time<input type="time" value={draft.startTime||""} onChange={e=>setDraft({...draft,startTime:e.target.value})}/></label><label className="field-label">End time<input type="time" value={draft.endTime||""} onChange={e=>setDraft({...draft,endTime:e.target.value})}/></label></div>
     <div className="info-strip"><Clock3 size={16}/><span>Standard: <b>{draft.standardHours}h</b></span><span>Shift: <b>{hoursLabel(durationMinutes(draft.startTime,draft.endTime))}</b></span></div>
     <CoworkerPicker coworkers={data.coworkers} selectedIds={draft.coworkerIds||[]} excludedIds={draft.coworkerOffIds||[]} onChange={coworkerIds=>setDraft({...draft,coworkerIds,coworkerOffIds:(draft.coworkerOffIds||[]).filter(id=>!coworkerIds.includes(id))})}/>
    </div>
    {(draft.additionalShifts||[]).map((shift,index)=><div className="shift-segment-card extra-segment-card" key={index}>
     <div className="shift-editor-heading"><h3>Shift {index+2}</h3><button className="text-button danger-text" onClick={()=>removeAdditionalShift(index)}><Trash2 size={14}/>Remove shift</button></div>
     <SelectField label="Branch" value={shift.branchId} placeholder="Choose a branch" options={data.branches.map(b=>({value:b.id,label:b.name,description:b.standardHours+" standard hours"}))} onChange={value=>changeAdditionalBranch(index,value)}/>
     <SelectField label="Shift" value={shift.shiftId} placeholder="Choose a shift" options={(branchOf(shift.branchId)?.shifts||[]).map(s=>({value:s.id,label:s.name,description:s.startTime+" – "+s.endTime}))} onChange={value=>changeAdditionalShift(index,value)}/>
     <div className="form-grid"><label className="field-label">Start time<input type="time" value={shift.startTime} onChange={e=>setDraft({...draft,additionalShifts:(draft.additionalShifts||[]).map((x,i)=>i===index?{...x,startTime:e.target.value}:x)})}/></label><label className="field-label">End time<input type="time" value={shift.endTime} onChange={e=>setDraft({...draft,additionalShifts:(draft.additionalShifts||[]).map((x,i)=>i===index?{...x,endTime:e.target.value}:x)})}/></label></div>
     <div className="info-strip"><Clock3 size={16}/><span>Standard: <b>{shift.standardHours}h</b></span><span>Shift: <b>{hoursLabel(durationMinutes(shift.startTime,shift.endTime))}</b></span></div>
     <CoworkerPicker coworkers={data.coworkers} selectedIds={shift.coworkerIds||[]} excludedIds={draft.coworkerOffIds||[]} onChange={coworkerIds=>setDraft(p=>p?{...p,coworkerOffIds:(p.coworkerOffIds||[]).filter(id=>!coworkerIds.includes(id)),additionalShifts:(p.additionalShifts||[]).map((item,i)=>i===index?{...item,coworkerIds}:item)}:p)}/>
    </div>)}
    <button className="btn btn-secondary wide add-shift-button" onClick={addAnotherShift}><Plus size={16}/>{(draft.additionalShifts||[]).length===0?"Add second shift":"Add another shift"}</button>
    <SelectField label="Extra hours worked (additional to selected shifts)" value={String(draft.extraMinutes)} options={extraChoices.map(m=>({value:String(m),label:m===0?"No extra hours":hoursLabel(m)}))} onChange={value=>setDraft({...draft,extraMinutes:Number(value)})}/>
    <div className="info-strip green-strip"><Activity size={16}/><span>Total: <b>{hoursLabel(minutes(draft))}</b></span><span>Standard: <b>{hoursLabel(standardMinutes(draft))}</b></span><span>Overtime: <b>{hoursLabel(overtime(draft))}</b></span></div>
   </>}
    <div className="other-shift-team-editor">
     <div className="other-shift-team-heading"><div><b>{draft.type==="off"?"People working while you're off":draft.type==="holiday"?"People working on this day":"Other shift team"}</b><small>Select their branch and shift, or Full Day</small></div><Users size={17}/></div>
     {(draft.otherShiftCoworkers||[]).map((person,index)=>{
      const ownIds=new Set(draft.type==="work"?[...(draft.coworkerIds||[]),...(draft.additionalShifts||[]).flatMap(shift=>shift.coworkerIds||[])]:[]);
      const usedIds=new Set((draft.otherShiftCoworkers||[]).filter((_,i)=>i!==index).map(item=>item.coworkerId).filter(Boolean));
      const personOptions=data.coworkers.filter(item=>!ownIds.has(item.id)&&!(draft.coworkerOffIds||[]).includes(item.id)&&(!usedIds.has(item.id)||item.id===person.coworkerId)).map(item=>({value:item.id,label:item.name}));
      return <div className="other-shift-row" key={index}>
       <SelectField label="Name" value={person.coworkerId} placeholder="Choose name" options={personOptions} onChange={coworkerId=>updateOtherShiftCoworker(index,{coworkerId})}/>
       <SelectField label="Branch" value={person.branchId||""} placeholder="Choose branch" options={data.branches.map(item=>({value:item.id,label:item.name}))} onChange={branchId=>changeOtherShiftBranch(index,branchId)}/>
        <SelectField label="Shift" value={person.fullDay?"__SHIFTLOG_FULL_DAY__":person.shiftId||""} placeholder="Choose shift" options={[{value:"__SHIFTLOG_FULL_DAY__",label:"Full Day",description:hoursLabel(fullDayMinutes(branchOf(person.branchId)))},...(branchOf(person.branchId)?.shifts||[]).map(shift=>({value:shift.id,label:shift.name,description:hoursLabel(durationMinutes(shift.startTime,shift.endTime))}))]} onChange={value=>changeOtherShiftSelection(index,value)}/>
       <button type="button" className="icon-btn small danger other-shift-remove" onClick={()=>removeOtherShiftCoworker(index)} aria-label="Remove person"><Trash2 size={15}/></button>
      </div>;
     })}
     <button type="button" className="btn btn-secondary wide other-shift-add" onClick={addOtherShiftCoworker} disabled={!data.coworkers.length||!data.branches.length}><Plus size={15}/>{(draft.otherShiftCoworkers||[]).length?"Add another person":"Select other shift people"}</button>
     {(!data.coworkers.length||!data.branches.length)&&<small className="other-shift-hint">{!data.coworkers.length?"Add coworker names in Settings first.":"Add a branch in Settings first."}</small>}
    </div>

    <div className="coworker-off-card">
     <div className="coworker-off-heading"><div><b>Coworkers off this day</b><small>Mark days off explicitly for accurate team reports.</small></div><CalendarDays size={17}/></div>
     <CoworkerPicker coworkers={data.coworkers} selectedIds={draft.coworkerOffIds||[]} excludedIds={[...(draft.type==="work"?[...(draft.coworkerIds||[]),...(draft.additionalShifts||[]).flatMap(shift=>shift.coworkerIds||[])]:[]),...(draft.otherShiftCoworkers||[]).map(person=>person.coworkerId).filter(Boolean)]} onChange={changeCoworkerOffIds} title="Select coworkers who are off"/>
    </div>
   <label className="field-label">Note (optional)<textarea rows={3} value={draft.note} onChange={e=>setDraft({...draft,note:e.target.value})} placeholder="Add a note for this day..."/></label>
   <div className="modal-actions">{recordsMap.has(draft.date)&&<button className="btn btn-danger" onClick={deleteDay}><Trash2 size={16}/>Delete</button>}<button className="btn btn-secondary" onClick={()=>setEditing(false)}>Cancel</button><button className="btn btn-primary" onClick={saveDay}><Check size={16}/>Save day</button></div>
  </div></div>}

{branchDraft&&<div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setBranchDraft(null);}}><div className="modal-panel"><div className="modal-header"><div><p className="eyebrow">BRANCH SETUP</p><h2>{data.branches.some(b=>b.id===branchDraft.id)?"Edit branch":"Add branch"}</h2></div><button className="icon-btn" onClick={()=>setBranchDraft(null)}><X/></button></div>
   <label className="field-label">Branch name<input value={branchDraft.name} onChange={e=>setBranchDraft({...branchDraft,name:e.target.value})} placeholder="Enter branch name"/></label><label className="field-label">Standard working hours<input type="number" min="0" max="24" step="0.25" value={branchDraft.standardHours} onChange={e=>setBranchDraft({...branchDraft,standardHours:Number(e.target.value)})}/></label>
   <div className="shift-editor-heading"><h3>Shift templates</h3><button className="text-button" onClick={()=>setBranchDraft({...branchDraft,shifts:[...branchDraft.shifts,{id:newId(),name:"New shift",startTime:"",endTime:""}]})}><Plus size={15}/>Add shift</button></div>
   {branchDraft.shifts.map(s=><div className="shift-edit" key={s.id}><div className="shift-edit-top"><input aria-label="Shift name" value={s.name} onChange={e=>setBranchDraft({...branchDraft,shifts:branchDraft.shifts.map(x=>x.id===s.id?{...x,name:e.target.value}:x)})}/><button className="icon-btn small danger" onClick={()=>setBranchDraft({...branchDraft,shifts:branchDraft.shifts.filter(x=>x.id!==s.id)})}><Trash2 size={15}/></button></div><div className="form-grid"><label className="field-label">Start<input type="time" value={s.startTime} onChange={e=>setBranchDraft({...branchDraft,shifts:branchDraft.shifts.map(x=>x.id===s.id?{...x,startTime:e.target.value}:x)})}/></label><label className="field-label">End<input type="time" value={s.endTime} onChange={e=>setBranchDraft({...branchDraft,shifts:branchDraft.shifts.map(x=>x.id===s.id?{...x,endTime:e.target.value}:x)})}/></label></div></div>)}
   <p className="helper">Set actual shift times here. Calendar entries use these templates for quick selection.</p><div className="modal-actions"><button className="btn btn-secondary" onClick={()=>setBranchDraft(null)}>Cancel</button><button className="btn btn-primary" onClick={saveBranch}><Check size={16}/>Save branch</button></div>
  </div></div>}

  {exportOpen&&<div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setExportOpen(false);}}><div className="modal-panel small-modal"><div className="modal-header"><div><p className="eyebrow">REPORT EXPORT</p><h2>Choose time format</h2></div><button className="icon-btn" onClick={()=>setExportOpen(false)}><X/></button></div><p className="muted">Export the complete selected date range, including the daily details and period totals.</p><div className="radio-row"><button className={exportFormat==="12"?"choice active":"choice"} onClick={()=>setExportFormat("12")}>12-hour<small>07:00 AM</small></button><button className={exportFormat==="24"?"choice active":"choice"} onClick={()=>setExportFormat("24")}>24-hour<small>07:00</small></button></div><button className="btn btn-excel wide" onClick={exportExcel} disabled={!validReportRange}><FileSpreadsheet size={17}/>Download Excel (.xlsx)</button><button className="btn btn-pdf wide" onClick={exportPdf} disabled={!validReportRange}><FileText size={17}/>Download PDF (.pdf)</button></div></div>}

  {pendingImport&&<div className="modal-backdrop"><div className="modal-panel small-modal"><div className="modal-header"><div><p className="eyebrow">RESTORE BACKUP</p><h2>Replace current data?</h2></div><button className="icon-btn" onClick={()=>setPendingImport(null)}><X/></button></div><p className="muted">This backup contains {pendingImport.branches.length} branches, {pendingImport.records.length} day records and {pendingImport.coworkers.length} coworkers. Restoring replaces the saved data on this device.</p><div className="modal-actions"><button className="btn btn-secondary" onClick={()=>setPendingImport(null)}>Cancel</button><button className="btn btn-primary" onClick={restoreBackup}>Restore backup</button></div></div></div>}
 </main>;
}

type SelectOption={value:string;label:string;description?:string};
function SelectField({label,value,options,onChange,placeholder="Choose an option"}:{label:string;value:string;options:SelectOption[];onChange:(value:string)=>void;placeholder?:string}){
 const [open,setOpen]=useState(false);
 const selected=options.find(option=>option.value===value);
 return <div className="field-label custom-select-field">
  <span className="field-label-text">{label}</span>
  <div className={"custom-select"+(open?" is-open":"")}>
   <button type="button" className="custom-select-trigger" aria-haspopup="listbox" aria-expanded={open} onClick={()=>setOpen(current=>!current)}>
    <span className={selected?"":"custom-select-placeholder"}>{selected?.label||placeholder}</span>
    <ChevronDown size={17}/>
   </button>
   {open&&<div className="custom-select-options" role="listbox" aria-label={label}>
    {options.length?options.map(option=><button type="button" role="option" aria-selected={option.value===value} key={option.value} className={option.value===value?"custom-select-option selected":"custom-select-option"} onClick={()=>{onChange(option.value);setOpen(false);}}>
     <span>{option.label}{option.description&&<small>{option.description}</small>}</span>{option.value===value&&<Check size={16}/>}
    </button>):<div className="custom-select-empty">No options available</div>}
   </div>}
  </div>
 </div>;
}

function CoworkerPicker({coworkers,selectedIds,onChange,title="Who worked with you on this shift?",excludedIds=[]}:{coworkers:AppData["coworkers"];selectedIds:string[];onChange:(ids:string[])=>void;title?:string;excludedIds?:string[]}){
 return <div className="coworker-picker"><div className="coworker-picker-heading"><span>{title}</span><small>Saved to JSON · Included in Team Reports</small></div>
  {coworkers.filter(person=>selectedIds.includes(person.id)||!excludedIds.includes(person.id)).length>0?<div className="coworker-options">{coworkers.filter(person=>selectedIds.includes(person.id)||!excludedIds.includes(person.id)).map(person=>{const selected=selectedIds.includes(person.id);return <button type="button" key={person.id} aria-pressed={selected} className={selected?"coworker-choice selected":"coworker-choice"} onClick={()=>onChange(selected?selectedIds.filter(id=>id!==person.id):[...selectedIds,person.id])}>{selected&&<Check size={14}/>}<span>{person.name}</span></button>;})}</div>:<p className="muted coworker-empty">Add coworker names in Settings first.</p>}
 </div>;
}

function Stat({icon,label,value,accent}:{icon:React.ReactNode;label:string;value:string;accent:string}){
 return <div className={"stat-card "+accent}><div className="stat-icon">{icon}</div><span>{label}</span><strong>{value}</strong></div>;
}
function Nav({active,label,icon,onClick}:{active:boolean;label:string;icon:React.ReactNode;onClick:()=>void}){
 return <button type="button" className={active?"nav-item active":"nav-item"} aria-current={active?"page":undefined} onClick={onClick}>{icon}<span>{label}</span></button>;
}