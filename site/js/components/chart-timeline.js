import { element, svgNode } from '../ui/dom.js';
import { formatDate, formatDateRange } from '../core/format.js';
import { buildTimeSeries, recommendedScale } from '../core/timeseries.js';
import { chartDomain, linePaths, plotPoints } from '../core/chart-geometry.js';
import { earliestDate, latestDate } from '../core/anomalies.js';
import { clampWindow, dateAt, dayIndex, localChartPeriod } from '../state/chart-selection.js';

/* Обзор всегда берёт историю канала и фильтров, независимо от периода графика. */
export function chartTimeline(context, { onPreview } = {}) {
 const node=element('div','chart-timeline');
 const toolbar=element('div','chart-timeline__toolbar');
 const caption=element('span','chart-timeline__caption','Вся история · выделите период');
 const reset=element('button','chart-toggle','Вернуть общий период');
 reset.type='button'; reset.disabled=!context.periodControl?.local;
 reset.addEventListener('click',()=>context.periodControl?.onReset?.());
 toolbar.append(caption,reset);node.append(toolbar);
 if (!context.rows.length) { caption.textContent='Нет данных для таймлайна';return {node,draw:()=>{}}; }
 const rows=context.select({from:earliestDate(context.rows),to:latestDate(context.rows)}).rows;
 if (!rows.length) { caption.textContent='Нет данных для таймлайна';return {node,draw:()=>{}}; }
 const bounds={from:earliestDate(rows),to:latestDate(rows)};
 const history=buildTimeSeries(rows,bounds,recommendedScale(bounds));
 const stage=element('div','chart-timeline__stage');node.append(stage);
 /* J-57: дата под курсором при наведении и выбираемый диапазон при перетаскивании — рядом с курсором */
 const tip=element('div','chart-tooltip chart-timeline__tip glass');tip.hidden=true;tip.setAttribute('aria-hidden','true');
 const domain=chartDomain(history,[],null);
 const last=dayIndex(bounds.to,bounds.from);
 const commit=(range)=>context.setState(localChartPeriod(context.state,range));
 let current=clampWindow(context.period,bounds);
 let activeEdge=null;
 let paintedWidth=0;
 let cancelActiveDrag=null;
 function paint(force=false) {
  const width=Math.round(stage.clientWidth); if(!width || (!force && width===paintedWidth))return;
  /* Repaint заменяет SVG/capture: незавершённый preview возвращаем к периоду расчёта. */
  cancelActiveDrag?.();
  paintedWidth=width;
  const focused=stage.contains(document.activeElement) ? document.activeElement.getAttribute('data-edge') : null;
  const inner=Math.max(1,width-20);
  const x=(date)=>10+(last?dayIndex(date,bounds.from)/last*inner:inner/2);
  const svg=svgNode('svg','chart-timeline__svg',{width,height:64,viewBox:`0 0 ${width} 64`,'aria-label':'Выбор периода графика по всей истории',role:'group'});
  const paths=svgNode('g','chart-timeline__preview',{transform:'translate(10 4)'});
  for(const d of linePaths(plotPoints(history,{width:inner,height:34,...domain}))) paths.append(svgNode('path',null,{d}));
  const left=x(current.from),right=x(current.to);
  const window=svgNode('rect','chart-timeline__window',{x:left,y:2,width:Math.max(2,right-left),height:40,'data-edge':'window'});
  svg.append(paths,window);
  for(const edge of ['from','to']) {
   const handle=svgNode('rect','chart-timeline__handle',{x:x(current[edge])-5,y:2,width:10,height:40,rx:3,tabindex:0,role:'slider','data-edge':edge,'aria-label':edge==='from'?'Начало периода графика':'Конец периода графика','aria-valuemin':0,'aria-valuemax':last,'aria-valuenow':dayIndex(current[edge],bounds.from),'aria-valuetext':formatDate(current[edge])});
   handle.addEventListener('keydown',(event)=>{
    let offset=null;const index=dayIndex(current[edge],bounds.from);
    if(event.key==='ArrowLeft')offset=index-(event.shiftKey?7:1);
    if(event.key==='ArrowRight')offset=index+(event.shiftKey?7:1);
    if(event.key==='Home')offset=0;
    if(event.key==='End')offset=last;
    if(offset===null)return;event.preventDefault();
    const limit=edge==='from'?[0,dayIndex(current.to,bounds.from)]:[dayIndex(current.from,bounds.from),last];
    current={...current,[edge]:dateAt(bounds.from,Math.max(limit[0],Math.min(limit[1],offset)))};
    commit(current);
    document.querySelector(`.chart-timeline__handle[data-edge="${edge}"]`)?.focus();
   });
   svg.append(handle);
  }
  for(const [date,anchor] of [[bounds.from,'start'],[bounds.to,'end']]) {
   const label=svgNode('text','chart-axis-label',{x:anchor==='start'?10:width-10,y:59,'text-anchor':anchor});label.textContent=formatDate(date);svg.append(label);
  }
  caption.textContent=`Вся история · ${formatDateRange(current.from,current.to)}`;
  const at=(event)=>Math.max(0,Math.min(last,Math.round((event.clientX-svg.getBoundingClientRect().left-10)/inner*last)));
  const showTip=(event,text)=>{
   tip.textContent=text;tip.hidden=false;
   tip.style.setProperty('--tooltip-x',`${Math.round(event.clientX-svg.getBoundingClientRect().left)}px`);
   tip.style.setProperty('--tooltip-y','0px');
  };
  let drag=null;
  const cancelThisDrag=()=>{
   if(!drag)return false;
   current=drag.initial;drag=null;tip.hidden=true;
   onPreview?.({...context.period});
   return true;
  };
  cancelActiveDrag=cancelThisDrag;
  svg.addEventListener('pointerdown',(event)=>{
   if(event.button!==0)return;event.preventDefault();
   activeEdge=event.target.getAttribute('data-edge');
   drag={start:at(event),initial:{...current}};svg.setPointerCapture(event.pointerId);
  });
  const update=(event)=>{
   if(!drag)return; const index=at(event);
   if(activeEdge==='from')current={...current,from:dateAt(bounds.from,Math.min(index,dayIndex(current.to,bounds.from)))};
   else if(activeEdge==='to')current={...current,to:dateAt(bounds.from,Math.max(index,dayIndex(current.from,bounds.from)))};
   else if(activeEdge==='window')current=clampWindow({from:dateAt(drag.initial.from,index-drag.start),to:dateAt(drag.initial.to,index-drag.start)},bounds);
   else current={from:dateAt(bounds.from,Math.min(index,drag.start)),to:dateAt(bounds.from,Math.max(index,drag.start))};
   window.setAttribute('x',x(current.from));window.setAttribute('width',Math.max(2,x(current.to)-x(current.from)));
   for(const handle of svg.querySelectorAll('.chart-timeline__handle')) {
    const edge=handle.getAttribute('data-edge');
    handle.setAttribute('x',x(current[edge])-5);
    handle.setAttribute('aria-valuenow',dayIndex(current[edge],bounds.from));
    handle.setAttribute('aria-valuetext',formatDate(current[edge]));
   }
   onPreview?.({...current,preset:'custom'});
   caption.textContent=`Вся история · ${formatDateRange(current.from,current.to)}`;
   showTip(event,formatDateRange(current.from,current.to));
  };
  svg.addEventListener('pointermove',(event)=>{if(drag)update(event);else showTip(event,formatDate(dateAt(bounds.from,at(event))));});
  svg.addEventListener('pointerleave',()=>{if(!drag)tip.hidden=true;});
  svg.addEventListener('pointerup',(event)=>{if(!drag)return;update(event);drag=null;tip.hidden=true;commit(current);});
  const cancel=()=>{if(cancelThisDrag())paint(true);};
  svg.addEventListener('pointercancel',cancel);
  svg.addEventListener('lostpointercapture',()=>{if(drag)cancel();});
  stage.replaceChildren(svg,tip);
  if(focused) svg.querySelector(`[data-edge="${focused}"]`)?.focus();
 }
 return {node,draw:()=>{const observer=new ResizeObserver(()=>stage.isConnected?paint():observer.disconnect());observer.observe(stage);paint();if(document.fonts?.status==='loading')document.fonts.ready.then(()=>stage.isConnected&&paint(true));}};
}
