export type DayType = "work" | "off" | "holiday";
export interface ShiftTemplate { id:string; name:string; startTime:string; endTime:string; }
export interface Branch { id:string; name:string; standardHours:number; shifts:ShiftTemplate[]; }
export interface Coworker { id:string; name:string; }
export interface OtherShiftCoworkerAssignment { coworkerId:string; shiftName:string; branchId?:string; shiftId?:string; fullDay?:boolean; }
export interface WorkShiftEntry { branchId:string; shiftId:string; startTime:string; endTime:string; standardHours:number; coworkerIds?:string[]; }
export interface DayRecord { date:string; type:DayType; branchId?:string; shiftId?:string; startTime?:string; endTime?:string; standardHours:number; coworkerIds?:string[]; otherShiftCoworkers?:OtherShiftCoworkerAssignment[]; otherShiftCoworkerIds?:string[]; additionalShifts?:WorkShiftEntry[]; extraMinutes:number; coworkerOffIds?:string[]; note:string; updatedAt:string; }
export interface AppSettings { userName:string; timeFormat:"12"|"24"; weekStartsOn:"monday"|"sunday"; offWeekdays:number[]; showSeconds:boolean; }
export interface AppData { schemaVersion:1; settings:AppSettings; branches:Branch[]; records:DayRecord[]; coworkers:Coworker[]; }