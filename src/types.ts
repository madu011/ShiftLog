export type DayType = "work" | "off" | "holiday";
export interface ShiftTemplate { id:string; name:string; startTime:string; endTime:string; }
export interface Branch { id:string; name:string; standardHours:number; shifts:ShiftTemplate[]; }
export interface DayRecord { date:string; type:DayType; branchId?:string; shiftId?:string; startTime?:string; endTime?:string; extraMinutes:number; standardHours:number; note:string; updatedAt:string; }
export interface AppSettings { userName:string; timeFormat:"12"|"24"; weekStartsOn:"monday"|"sunday"; offWeekdays:number[]; }
export interface AppData { schemaVersion:1; settings:AppSettings; branches:Branch[]; records:DayRecord[]; }