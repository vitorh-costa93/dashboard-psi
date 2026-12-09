import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
function render(rules,wellz={}){
  const elements={'agenda-map':{style:{},innerHTML:''},'agenda-map-nota':{textContent:''}};
  const ctx=vm.createContext({document:{getElementById:id=>elements[id]},
    hojeSemHora:()=>new Date(2026,9,21),MAPA_AGENDA_JANELA_DIAS:90,DIA_MS:86400000,
    nomesPacientesAtivosNoCadastro:()=>new Set(['Ana']),_regrasAgendaSlots:rules,
    _rows:[{_paciente:'Ana',_data:new Date(2026,9,19),_comparecimento:'Sim',_horario:'Seg 09:00'}],
    horaDoHorario:()=>9,WELLZ_HORARIOS_FIXOS:wellz,LIMITE_ATENDIMENTOS_DIA:7,
    iniciais:s=>s,escHtml:s=>s.replaceAll('<','&lt;'),vazioHtml:s=>s});
  const start=html.indexOf('function renderMapaAgenda(){');
  vm.runInContext(html.slice(start,html.indexOf('\n// ── Pacientes por gênero',start)),ctx);
  ctx.renderMapaAgenda();
  return elements;
}
const rule=(nome,frequencia)=>({dia:1,hora:9,nome,frequencia});
test('quinzenal sozinho ganha cor, texto e explicação de vaga alternada',()=>{
  const el=render([rule('Ana','quinzenal')]);
  assert.match(el['agenda-map'].innerHTML,/class="hc ho hq"/);
  assert.match(el['agenda-map'].innerHTML,/Ana · 15d \+ vaga/);
  assert.match(el['agenda-map'].innerHTML,/vaga para revezar na semana alternada/);
  assert.doesNotMatch(html,/id="agenda-map-nota"/);
});
test('semanal e dois quinzenais no mesmo horário não indicam vaga',()=>{
  for(const rules of [[rule('Ana','semanal')],[rule('Ana','quinzenal'),rule('Bia','quinzenal')]]){
    const result=render(rules)['agenda-map'].innerHTML;
    assert.doesNotMatch(result,/hc ho hq|15d \+ vaga/);
    assert.match(result,/class="hc ho"/);
  }
});
test('Wellz prevalece e histórico sem recorrência não sugere vaga',()=>{
  const wellz=render([rule('Ana','quinzenal')],{1:[9]})['agenda-map'].innerHTML;
  assert.match(wellz,/class="hc hw"/);
  assert.doesNotMatch(wellz,/hc ho hq/);
  assert.doesNotMatch(render(null)['agenda-map'].innerHTML,/hc ho hq/);
});
test('legenda descreve ocupação e não níveis de faltas',()=>{
  const legend=html.slice(html.indexOf('<h3>Mapa da agenda'),html.indexOf('id="agenda-map"'));
  assert.match(legend,/Livre/);
  assert.match(legend,/Ocupado/);
  assert.match(legend,/Quinzenal · vaga para revezar/);
  assert.doesNotMatch(legend,/Sem faltas|Poucas|Média|Alta/);
});

test('total conta sete horários mesmo com oito pacientes e deduplica Wellz',()=>{
  const rules=[9,10,13,14,16,17,18].map(hora=>({...rule('Ana','semanal'),dia:3,hora}));
  rules.push({...rule('Bia','quinzenal'),dia:3,hora:16});
  const result=render(rules,{3:[17,18]})['agenda-map'].innerHTML;
  assert.match(result,/title="7 horários ocupados \/ limite de 7">7\/7/);
  assert.doesNotMatch(result,/>8\/7|>10\/7/);
});

test('mapa considera apenas recorrências vigentes na data, sem horário antigo ou futuro',async()=>{
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const begin=html.indexOf('async function carregarHorariosAtivos(){');
  const end=html.indexOf('\nfunction processAndRender()',begin);
  const rules=[
    {paciente_id:'p',dia_semana:2,horario:'09:00',frequencia:'semanal',vigencia_inicio:'2026-09-18',vigencia_fim:'2026-12-06'},
    {paciente_id:'p',dia_semana:2,horario:'15:00',frequencia:'semanal',vigencia_inicio:'2026-12-07',vigencia_fim:null},
    {paciente_id:'q',dia_semana:4,horario:'16:00',frequencia:'quinzenal',vigencia_inicio:'2027-01-07',vigencia_fim:null}
  ];
  const ctx=vm.createContext({Date,Map,Set,console,anoMes:()=> '2026-12',agendaHoje:()=> '2026-12-09',buscarAgendaMes:async()=>({patients:[{id:'p',nome:'Ana',ativo:true},{id:'q',nome:'Bia',ativo:true}],rules}),renderMapaAgenda:()=>{},document:{getElementById:()=>null}});
  vm.runInContext('let _horariosAtivosRegras=null,_horariosAtivosCarregando=false,_regrasAgendaSlots=null;'+html.slice(begin,end)+'\nthis.result=async()=>{await carregarHorariosAtivos();return {slots:_regrasAgendaSlots,total:_horariosAtivosRegras}}',ctx);
  const result=await ctx.result();
  assert.equal(result.total,1);assert.equal(result.slots.length,1);assert.equal(result.slots[0].hora,15);
});

test('perfil do mapa navega entre pacientes por ID e conserva acesso à vaga',async()=>{
  const begin=html.indexOf('let _perfilMapa=null;');
  const end=html.indexOf('async function abrirNovoPacienteNoHorario',begin);
  const opened=[];let confirmed=true;
  const elements={};for(const id of ['perfil-mapa-nav','perfil-mapa-vaga','perfil-mapa-posicao','perfil-mapa-anterior','perfil-mapa-proximo'])elements[id]={hidden:false,disabled:false,textContent:''};
  const rules=[{dia:3,hora:13,paciente_id:'id-a',frequencia:'quinzenal'},{dia:3,hora:13,paciente_id:'id-b',frequencia:'quinzenal'},{dia:2,hora:9,paciente_id:'id-c',frequencia:'quinzenal'}];
  const ctx=vm.createContext({Date,Set,_regrasAgendaSlots:rules,_agendaState:null,anoMes:()=> '2026-12',buscarAgendaMes:async()=>({patients:[]}),abrirPerfilPaciente:async id=>opened.push(id),appConfirm:async()=>confirmed,toast:()=>{},document:{getElementById:id=>elements[id]},fecharPerfilPaciente:()=>{},abrirNovoPacienteNoHorario:()=>{}});
  vm.runInContext(html.slice(begin,end)+'\nthis.estado=()=>_perfilMapa;',ctx);
  await ctx.abrirPerfilDoMapa(3,13);assert.equal(opened[0],'id-a');
  confirmed=false;await ctx.navegarPerfilMapa(1);assert.equal(opened.length,1);
  confirmed=true;await ctx.navegarPerfilMapa(1);assert.equal(opened[1],'id-b');
  await ctx.abrirPerfilDoMapa(2,9);ctx.atualizarNavegacaoPerfilMapa();assert.equal(elements['perfil-mapa-vaga'].hidden,false);assert.equal(elements['perfil-mapa-nav'].hidden,true);
});
