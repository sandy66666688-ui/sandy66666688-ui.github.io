(function(root,factory){
  if(typeof module==='object' && module.exports)module.exports=factory();
  else root.ATAReminders=factory();
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  // Window-local hints only: no background delivery, permissions or task mutations.
  function upcoming(tasks,now=new Date(),lead=5){
    const current=now.getTime(), limit=[5,10,15].includes(lead)?lead:5, result=[];
    for(const task of tasks){
      if(['completed','cancelled'].includes(task.status) || !Number.isFinite(task.start) || !/^\d{4}-\d{2}-\d{2}$/.test(task.date))continue;
      const start=new Date(task.date+'T00:00:00');start.setMinutes(task.start);
      if(!Number.isFinite(start.getTime()))continue;
      // A reminder (one time point) is always told 5 minutes before, whatever lead the settings choose.
      const events=[], within=task.point==='start' || task.point==='end'?5:limit;
      // A reminder has one time and one notice: an end-type reminder's time is its end.
      if(task.status!=='in_progress')events.push([task.point==='end'?'end':'start',start.getTime()]);
      if(current>=start.getTime() && !task.durationEstimated && Number.isFinite(task.duration) && task.duration>0)events.push(['end',start.getTime()+task.duration*60000]);
      for(const [kind,time] of events){
        const remaining=(time-current)/60000;
        if(remaining>0 && remaining<=within)result.push({id:task.id,kind,time,minutes:Math.ceil(remaining),key:JSON.stringify([task.id,task.date,task.start,task.duration,task.status,kind])});
      }
    }
    return result.sort((a,b)=>a.time-b.time);
  }
  return {upcoming};
});
