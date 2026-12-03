import {requireAuth,supabase} from './_auth.js';
import {cached} from './_cache.js';
import {buildOccurrences,inferRule,isoAddDays,marcarSessoesPagas,monthBounds,normalizeMonth,normalizeTime} from '../lib/agenda.js';
import {INICIO_SEMANAL,TARIFAS,TIPOS,WELLZ_NOME,ehSexta,linhasDashboard,linhasDetalhadas,quantidade,sextasDoMes,valorSemana} from '../lib/wellz.js';
async function rest(path,options={},label='Falha no banco'){const r=await supabase('/rest/v1/'+path,options),data=await r.json().catch(()=>null);if(!r.ok){if(data?.code==='23505'&&/pacientes_nome_key/.test(data.message||''))throw new Error('Já existe um paciente cadastrado com esse nome.');if(label==='Não foi possível salvar o lote'&&data?.message)throw new Error(`${label}: ${String(data.message).slice(0,300)}`);throw new Error(`${label}: ${r.status}`);}return data;}
// Paginação em paralelo: 1ª página traz o total (Content-Range) e as demais saem juntas,
// em vez de uma consulta por vez.
async function restAll(path,size,label){
  const pedir=from=>supabase('/rest/v1/'+path,{headers:{Range:`${from}-${from+size-1}`,Prefer:'count=exact'}});
  const r0=await pedir(0),first=await r0.json().catch(()=>null);
  if(!r0.ok||!Array.isArray(first))throw new Error(`${label}: ${r0.status}`);
  const total=Number(String(r0.headers?.get?.('content-range')||'').split('/')[1]);
  if(!Number.isFinite(total)||first.length>=total)return first;
  const froms=[];for(let f=size;f<total;f+=size)froms.push(f);
  const pages=await Promise.all(froms.map(async f=>{const r=await pedir(f),d=await r.json().catch(()=>null);if(!r.ok||!Array.isArray(d))throw new Error(`${label}: ${r.status}`);return d;}));
  return first.concat(...pages);
}
async function allSessions(){return restAll('sessoes?select=data_sessao,genero,faixa_etaria,modalidade,horario,comparecimento,motivo,valor_sessao,sessoes_cobradas,valor_total,valor_final,cnpj,comentario,pacientes!inner(nome,ativo,genero,faixa_etaria,modalidade),convenios(nome)&order=data_sessao.asc,id.asc',1000,'Falha ao carregar sessões');}
async function allAgendaSessions(){const rows=[];for(let from=0;;from+=500){const page=await rest('sessoes?select=id,paciente_id,data_sessao,horario,comparecimento,convenio_id,modalidade,valor_sessao&order=data_sessao.asc',{headers:{Range:`${from}-${from+499}`}},'Falha ao carregar histórico');rows.push(...page);if(page.length<500)break;}return rows;}
// Wellz: lançamento semanal (5 quantidades) + histórico mensal fixo. Vira linhas
// extras no dashboard e na tabela detalhada; ver lib/wellz.js.
async function wellzDados(){
  const[semanas,historico,pac]=await Promise.all([rest('wellz_semanas?select=*&order=semana_ref.asc',{},'Falha ao carregar Wellz'),rest('wellz_historico?select=*&order=mes.asc',{},'Falha ao carregar Wellz'),rest(`pacientes?select=id&nome=eq.${WELLZ_NOME}&limit=1`,{},'Falha ao carregar Wellz')]);
  return{semanas,historico,pacienteId:pac[0]?.id||null};
}
const DIA_ABREV=['','Seg','Ter','Qua','Qui','Sex','Sáb','Dom'];
// Mesmo formato da "chave concatenada" que os pacientes legados ja tinham
// (ex: "Leonice | Ter 09h", vindo da planilha) -- sem isso o paciente cadastrado
// pela Agenda aparecia so com o nome cru nos dropdowns de Prontuarios/Documentos.
// 17/09/2026: nome exibido resumido trocou de "só o primeiro nome" para
// "primeiro + último nome"; em 25/09/2026 passou a "dois primeiros nomes" (Vitor Hugo da Costa → Vitor Hugo; partículas da/de/do/dos/e entram junto com o nome seguinte). Mesmo critério da função SQL
// nome_exibicao_paciente()) -- ex.: "Vitor Costa | Sex 15h", não "Vitor |
// Sex 15h".
function nomeExibicao(nome){
  const partes=String(nome||'').trim().split(/\s+/).filter(Boolean);
  if(partes.length<=1)return partes[0]||'';
  let fim=2;
  if(/^(d[aeo]s?|e)$/i.test(partes[1])&&partes.length>2)fim=3;
  return partes.slice(0,fim).join(' ');
}
function rotuloAgenda(nome,diaSemana,horario){
  const nomeCurto=nomeExibicao(nome);
  const [h,m]=String(horario||'').split(':');
  if(!h)return nomeCurto;
  // h já vem com dois dígitos ("09") -- NÃO usar Number(h) aqui, senão vira "9h"
  // em vez de "09h" (padrão da planilha legada, ex.: "Ter 09h", "Sex 07h30").
  const horaLabel=h+'h'+(m&&m!=='00'?m:'');
  return nomeCurto+' | '+(DIA_ABREV[diaSemana]||'')+' '+horaLabel;
}
function mesesSeguintes(mesInicial,n){const out=[];let[y,m]=mesInicial.split('-').map(Number);for(let i=0;i<n;i++){out.push(`${y}-${String(m).padStart(2,'0')}`);m++;if(m>12){m=1;y++;}}return out;}
function historicalStatus(value,date){if(String(date)>=agendaToday())return'agendado';const v=String(value||'').toLowerCase();if(/cancel/.test(v))return'cancelado';if(/falta|faltou|ausente|não compareceu|nao compareceu/.test(v))return'falta';return'realizado';}
function normalizarFaixa(v){const s=String(v||'').trim().slice(0,30);return s==='Adulto'?'Adulta':(s||null);}
function brDate(v){const[y,m,d]=String(v).split('-');return`${d}/${m}/${y}`;}function agendaToday(){const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()),get=t=>parts.find(x=>x.type===t)?.value;return`${get('year')}-${get('month')}-${get('day')}`;}function text(v,max=160){const s=String(v||'').trim();if(!s||s.length>max)throw new Error('Campo obrigatório inválido');return s;}function status(v){return['ativo','pausado','inativo'].includes(v)?v:'ativo';}
async function allSessionBalances(){const rows=await restAll('sessoes?select=paciente_id,sessoes_cobradas,sessao_consumida&order=id.asc',1000,'Falha ao carregar saldos');return rows.reduce((out,row)=>{out[row.paciente_id]=(out[row.paciente_id]||0)+Number(row.sessoes_cobradas||0)-Number(row.sessao_consumida||0);return out;},{});}
async function state(month){const{first,last}=monthBounds(month);const[patients,rules,appointments,insurances,balances]=await Promise.all([rest('pacientes?select=id,nome,ultimo_label,ativo,status_operacional,pausado_ate,inativo_em,contabiliza_cnpj,data_nascimento,responsavel_nome,cpf_paciente,cpf_responsavel,telefone,inicio_atendimentos,data_anamnese,genero,faixa_etaria,modalidade,atualizado_em&order=nome.asc'),rest(`recorrencias_atendimento?select=*&vigencia_inicio=lte.${last}&or=(ativo.eq.true,and(ativo.eq.false,vigencia_fim.gte.${first}))&order=vigencia_inicio.desc`),rest(`agenda_atendimentos?select=*,pacientes(nome,status_operacional),convenios(nome),sessoes(sessoes_cobradas,sessao_consumida,valor_final,comentario)&data_atendimento=gte.${first}&data_atendimento=lte.${last}&order=data_atendimento.asc,horario.asc`),rest('convenios?select=id,nome&ativo=eq.true&order=nome.asc'),allSessionBalances()]);const wellz=await rest(`wellz_semanas?select=*&semana_ref=gte.${first}&semana_ref=lte.${last}&order=semana_ref.asc`,{},'Falha ao carregar Wellz');return{month,patients,rules:rules.filter(r=>!r.vigencia_fim||r.vigencia_fim>=first).map(r=>({...r,ativo:true})),appointments,insurances,balances,wellz:{tarifas:TARIFAS,tipos:TIPOS,inicio:INICIO_SEMANAL,sextas:sextasDoMes(month,INICIO_SEMANAL),semanas:wellz}};}
async function agenda(req,res){
 if(req.method==='GET'){const mes=normalizeMonth(req.query.month||new Date().toISOString().slice(0,7));return res.status(200).json(await cached('agenda:'+mes,()=>state(mes)));}
 if(req.method!=='POST')return res.status(405).json({error:'Method not allowed'});const b=req.body||{};
 if(b.action==='wellz_save'){
  const semana=text(b.semana_ref,10);
  if(!ehSexta(semana))throw new Error('A semana precisa ser referenciada por uma sexta-feira válida');
  if(semana<INICIO_SEMANAL)throw new Error('O lançamento semanal vale a partir de '+brDate(INICIO_SEMANAL)+'; antes disso vale o histórico mensal');
  const c=Object.fromEntries(TIPOS.map(t=>[t.key,quantidade(b[t.key]??0)]));
  const row={semana_ref:semana,...c,valor_total:valorSemana(c),atualizado_em:new Date().toISOString()};
  const saved=await rest('wellz_semanas?on_conflict=semana_ref',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=representation'},body:JSON.stringify(row)},'Não foi possível salvar a semana da Wellz');
  return res.status(200).json(saved[0]||row);
 }
 if(b.action==='save_patient'){const st=status(b.status),birth=b.data_nascimento?String(b.data_nascimento):null,responsavel=String(b.responsavel_nome||'').trim()||null,inicioAtendimentos=b.inicio_atendimentos?String(b.inicio_atendimentos):null,genero=String(b.genero||'').trim().slice(0,30)||null,faixaEtaria=normalizarFaixa(b.faixa_etaria),modalidade=String(b.modalidade||'').trim().slice(0,30)||null,telefone=String(b.telefone||'').trim().slice(0,30)||null;if(birth&&!/^\d{4}-\d{2}-\d{2}$/.test(birth))throw new Error('Data de nascimento inválida');if(inicioAtendimentos&&!/^\d{4}-\d{2}-\d{2}$/.test(inicioAtendimentos))throw new Error('Início dos atendimentos inválido');if(responsavel&&responsavel.length>160)throw new Error('Responsável inválido');
  // CPF é opcional (paciente adulto sem responsável não precisa preencher o
  // bloco "Responsável", por exemplo) -- só valida formato quando algo foi
  // digitado. Aceita com ou sem pontuação; guarda só os 11 dígitos, igual à
  // constraint do banco (pacientes_cpf_*_formato).
  const soDigitos=v=>String(v||'').replace(/\D/g,'');
  const cpfPaciente=soDigitos(b.cpf_paciente)||null,cpfResponsavel=soDigitos(b.cpf_responsavel)||null;
  if(cpfPaciente&&!/^\d{11}$/.test(cpfPaciente))throw new Error('CPF do paciente inválido');
  if(cpfResponsavel&&!/^\d{11}$/.test(cpfResponsavel))throw new Error('CPF do responsável inválido');
  // data_anamnese nunca vem do cliente -- é preenchida automaticamente pelo
  // banco (aplicar_cadastro_primeira_anamnese) na primeira Anamnese
  // concluída, e depois disso só muda por essa mesma rotina, nunca por
  // edição manual do cadastro.
  const payload={nome:text(b.nome,120),status_operacional:st,ativo:st==='ativo',pausado_ate:st==='pausado'&&b.pausado_ate?b.pausado_ate:null,inativo_em:st==='inativo'?new Date().toISOString():null,contabiliza_cnpj:!!b.contabiliza_cnpj,data_nascimento:birth,responsavel_nome:responsavel,cpf_paciente:cpfPaciente,cpf_responsavel:cpfResponsavel,telefone,inicio_atendimentos:inicioAtendimentos,genero,faixa_etaria:faixaEtaria,modalidade,atualizado_em:new Date().toISOString()};let rows;if(b.id)rows=await rest(`pacientes?id=eq.${encodeURIComponent(b.id)}`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify(payload)},'Falha ao atualizar paciente');else rows=await rest('pacientes',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({...payload,ultima_chave:payload.nome,ultimo_label:nomeExibicao(payload.nome)})},'Falha ao cadastrar paciente');const patient=rows[0];
  // ultimo_label é puramente derivado para a interface. Atualiza-o após uma
  // edição de nome, preservando a recorrência ativa quando ela existir.
  const regras=await rest(`recorrencias_atendimento?select=dia_semana,horario&paciente_id=eq.${encodeURIComponent(patient.id)}&ativo=eq.true&order=vigencia_inicio.desc&limit=1`);
  const ultimoLabel=regras[0]?rotuloAgenda(patient.nome,regras[0].dia_semana,regras[0].horario):nomeExibicao(patient.nome);
  await rest(`pacientes?id=eq.${encodeURIComponent(patient.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({ultimo_label:ultimoLabel,atualizado_em:new Date().toISOString()})});
  patient.ultimo_label=ultimoLabel;
  if(modalidade){
    await Promise.all([
      rest(`sessoes?paciente_id=eq.${encodeURIComponent(patient.id)}&or=(modalidade.is.null,modalidade.eq.)`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({modalidade,atualizado_em:new Date().toISOString()})}),
      rest(`agenda_atendimentos?paciente_id=eq.${encodeURIComponent(patient.id)}&status=eq.agendado&sessao_id=is.null`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({modalidade,atualizado_em:new Date().toISOString()})})
    ]);
  }
  if(st!=='ativo'&&b.cancel_future){const today=new Date().toISOString().slice(0,10);await rest(`agenda_atendimentos?paciente_id=eq.${patient.id}&data_atendimento=gte.${today}&status=eq.agendado`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({status:'cancelado',atualizado_em:new Date().toISOString()})});}return res.status(200).json(patient);}
 if(b.action==='transfer_sessions'){const origem=text(b.origem_id,80),destino=text(b.destino_id,80),quantidade=Number(b.quantidade);if(!Number.isFinite(quantidade)||quantidade<=0)throw new Error('Quantidade inválida');const row=await rest('rpc/transferir_sessoes_paciente',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({p_origem_id:origem,p_destino_id:destino,p_quantidade:quantidade})},'Falha ao transferir sessões');return res.status(200).json(Array.isArray(row)?row[0]:row);}
 if(b.action==='patient_history'){const id=text(b.paciente_id,80);const rows=await rest(`recorrencias_atendimento?select=*&paciente_id=eq.${encodeURIComponent(id)}&order=vigencia_inicio.desc`,{},'Falha ao carregar histórico do paciente');return res.status(200).json(rows);}
 if(b.action==='next_appointment'){const id=text(b.paciente_id,80),hoje=agendaToday();const rows=await rest(`agenda_atendimentos?select=data_atendimento,horario&paciente_id=eq.${encodeURIComponent(id)}&status=eq.agendado&sessao_id=is.null&origem=eq.recorrencia&data_atendimento=gte.${hoje}&order=data_atendimento.asc&limit=1`);return res.status(200).json(rows[0]||null);}
 if(b.action==='save_recurrence'){const id=text(b.paciente_id,80),freq=String(b.frequencia||''),day=Number(b.dia_semana),start=text(b.vigencia_inicio,10),time=text(b.horario,5),valorSessao=Number(b.valor_sessao||0);if(!['semanal','quinzenal'].includes(freq))throw new Error('Frequência inválida');if(!Number.isInteger(day)||day<1||day>7)throw new Error('Dia da semana inválido');const current=await rest(`recorrencias_atendimento?select=id,vigencia_inicio&paciente_id=eq.${id}&ativo=eq.true`);for(const r of current){if(r.vigencia_inicio<start)await rest(`recorrencias_atendimento?id=eq.${r.id}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({ativo:false,vigencia_fim:isoAddDays(start,-1),atualizado_em:new Date().toISOString()})});else await rest(`recorrencias_atendimento?id=eq.${r.id}`,{method:'DELETE',headers:{Prefer:'return=minimal'}});}let plano=null;if(valorSessao>0){const planoRows=await rest('rpc/obter_ou_criar_plano_pacote',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({p_valor_sessao:valorSessao})},'Falha ao associar pacote');plano=Array.isArray(planoRows)?planoRows[0]:planoRows;}const rows=await rest('recorrencias_atendimento',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({paciente_id:id,frequencia:freq,dia_semana:day,horario:time,vigencia_inicio:start,convenio_id:b.convenio_id||null,modalidade:String(b.modalidade||'').trim()||null,valor_sessao:valorSessao,plano_pacote_id:plano?.id||null,ativo:true,origem:'manual'})},'Falha ao salvar recorrência');const paciente=await rest(`pacientes?select=nome&id=eq.${encodeURIComponent(id)}`);if(paciente[0]){const modRec=String(b.modalidade||'').trim()||null;await rest(`pacientes?id=eq.${encodeURIComponent(id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({ultimo_label:rotuloAgenda(paciente[0].nome,day,time),...(modRec?{modalidade:modRec}:{}),atualizado_em:new Date().toISOString()})});}
  // Ao mudar frequência/dia/horário, os atendimentos "agendado" futuros gerados
  // pela regra ANTIGA continuavam na agenda (ex.: paciente vira quinzenal mas
  // segue aparecendo toda semana -- ver Yasmin Garcia). Limpa os futuros ainda
  // não liquidados gerados por recorrência a partir da nova vigência e regera
  // pelos próximos 3 meses com a regra nova. Atendimentos avulsos (origem
  // 'manual') e já liquidados não são tocados.
  const regra=rows[0],hoje=agendaToday(),limpar=start>hoje?start:hoje;
  await rest(`agenda_atendimentos?paciente_id=eq.${encodeURIComponent(id)}&status=eq.agendado&sessao_id=is.null&origem=eq.recorrencia&data_atendimento=gte.${limpar}`,{method:'DELETE',headers:{Prefer:'return=minimal'}});
  const regen=[];
  for(const mes of mesesSeguintes(hoje.slice(0,7),3))for(const date of buildOccurrences(regra,mes)){if(date<limpar)continue;regen.push({paciente_id:id,recorrencia_id:regra.id,data_atendimento:date,horario:regra.horario,status:'agendado',convenio_id:regra.convenio_id,modalidade:regra.modalidade,valor_previsto:regra.valor_sessao,origem:'recorrencia'});}
  if(regen.length)await rest('agenda_atendimentos?on_conflict=paciente_id,data_atendimento,horario',{method:'POST',headers:{Prefer:'resolution=ignore-duplicates,return=minimal'},body:JSON.stringify(regen)},'Falha ao regenerar agenda');
  return res.status(200).json({...rows[0],plano_pacote_nome:plano?.nome||null});}
 if(b.action==='infer_recurrences'){const cutoff=isoAddDays(new Date().toISOString().slice(0,10),-180),[patients,sessions,existing]=await Promise.all([rest('pacientes?select=id,ativo,status_operacional&ativo=eq.true'),rest(`sessoes?select=paciente_id,data_sessao,horario,modalidade,valor_sessao,convenio_id&data_sessao=gte.${cutoff}&order=data_sessao.asc`),rest('recorrencias_atendimento?select=paciente_id&ativo=eq.true')]),known=new Set(existing.map(x=>x.paciente_id)),allowed=new Set(patients.filter(x=>(x.status_operacional||'ativo')==='ativo').map(x=>x.id)),groups=new Map();sessions.forEach(r=>{if(allowed.has(r.paciente_id)&&!known.has(r.paciente_id)){if(!groups.has(r.paciente_id))groups.set(r.paciente_id,[]);groups.get(r.paciente_id).push(r);}});let created=0;for(const[id,rows]of groups){const rule=inferRule(rows);if(!rule||rule.confianca<.5)continue;const last=rows.at(-1);await rest('recorrencias_atendimento',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify({paciente_id:id,frequencia:rule.frequencia,dia_semana:rule.dia_semana,horario:rule.horario,vigencia_inicio:rule.vigencia_inicio,convenio_id:last.convenio_id||null,modalidade:last.modalidade||null,valor_sessao:Number(last.valor_sessao||0),ativo:true,origem:'inferido'})});created++;}return res.status(200).json({created});}
 if(b.action==='seed_history'){const sessions=await allAgendaSessions(),raw=sessions.filter(x=>x.paciente_id&&/^\d{4}-\d{2}-\d{2}$/.test(String(x.data_sessao||''))&&String(x.data_sessao)<agendaToday()).map(x=>({sessao_id:x.id,paciente_id:x.paciente_id,data_atendimento:x.data_sessao,horario:normalizeTime(x.horario),status:historicalStatus(x.comparecimento,x.data_atendimento),convenio_id:x.convenio_id||null,modalidade:x.modalidade||null,valor_previsto:Number(x.valor_sessao||0),origem:'historico'})),rows=[...new Map(raw.map(x=>[x.paciente_id+'|'+x.data_atendimento+'|'+x.horario,x])).values()];for(let i=0;i<rows.length;i+=200)await rest('agenda_atendimentos?on_conflict=sessao_id',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify(rows.slice(i,i+200))},'Falha ao importar histórico');return res.status(200).json({processed:rows.length,collapsed:raw.length-rows.length,missing_time:rows.filter(x=>x.horario==='00:00').length,skipped:sessions.length-raw.length});}
 if(b.action==='generate_month'){const month=normalizeMonth(b.month),{first,last}=monthBounds(month),rules=await rest(`recorrencias_atendimento?select=*,pacientes!inner(ativo,status_operacional)&vigencia_inicio=lte.${last}&or=(ativo.eq.true,and(ativo.eq.false,vigencia_fim.gte.${first}))&pacientes.ativo=eq.true`),rows=[];for(const r of rules){if((r.pacientes?.status_operacional||'ativo')!=='ativo')continue;for(const date of buildOccurrences(r,month))rows.push({paciente_id:r.paciente_id,recorrencia_id:r.id,data_atendimento:date,horario:r.horario,status:'agendado',convenio_id:r.convenio_id,modalidade:r.modalidade,valor_previsto:r.valor_sessao,origem:'recorrencia'});}
  // Auto-limpeza: remove do mes os atendimentos "agendado" (nao liquidados,
  // gerados por recorrencia) que NAO batem mais com as recorrencias ativas
  // -- sobras de quando a frequencia/dia/horario do paciente eram outros.
  const chave=x=>x.paciente_id+'|'+x.data_atendimento+'|'+String(x.horario).slice(0,5);
  const validas=new Set(rows.map(chave));
  const existentes=await rest(`agenda_atendimentos?select=id,paciente_id,data_atendimento,horario&status=eq.agendado&sessao_id=is.null&origem=eq.recorrencia&data_atendimento=gte.${first}&data_atendimento=lte.${last}`);
  const remover=existentes.filter(x=>!validas.has(chave(x))).map(x=>x.id);
  if(remover.length)await rest(`agenda_atendimentos?id=in.(${remover.map(encodeURIComponent).join(',')})`,{method:'DELETE',headers:{Prefer:'return=minimal'}});
  if(rows.length)await rest('agenda_atendimentos?on_conflict=paciente_id,data_atendimento,horario',{method:'POST',headers:{Prefer:'resolution=ignore-duplicates,return=minimal'},body:JSON.stringify(rows)},'Falha ao gerar agenda');return res.status(200).json({generated:rows.length,removidos:remover.length});}
 if(b.action==='add_appointment'){const paciente_id=text(b.paciente_id,80),data_atendimento=text(b.data_atendimento,10),horario=normalizeTime(text(b.horario,5));if(!/^\d{4}-\d{2}-\d{2}$/.test(data_atendimento))throw new Error('Data inválida');const rows=await rest('agenda_atendimentos?on_conflict=paciente_id,data_atendimento,horario',{method:'POST',headers:{Prefer:'resolution=ignore-duplicates,return=representation'},body:JSON.stringify({paciente_id,data_atendimento,horario,status:'agendado',origem:'manual',valor_previsto:0})},'Falha ao adicionar atendimento');if(!rows.length)throw new Error('Já existe um atendimento para esse paciente nessa data e horário.');return res.status(200).json(rows[0]);}
 if(b.action==='settle_appointment'){const id=text(b.id,80),st=String(b.status||''),charged=Number(b.sessoes_cobradas||0),received=Number(b.valor_recebido||0);if(!['realizado','falta','cancelado'].includes(st))throw new Error('Escolha o resultado do atendimento');if(![charged,received].every(Number.isFinite)||charged<0||received<0)throw new Error('Valores de cobrança inválidos');const consumed=st==='realizado'?1:0;const comentario=String(b.comentario||'').trim().slice(0,500)||null;const row=await rest('rpc/finalizar_agenda_atendimento',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({p_agenda_id:id,p_status:st,p_sessoes_consumidas:consumed,p_sessoes_cobradas:charged,p_valor_recebido:received,p_comentario:comentario})},'Falha ao confirmar atendimento');return res.status(200).json(Array.isArray(row)?row[0]:row);}
 if(b.action==='settle_appointments_batch'){const itens=Array.isArray(b.items)?b.items:[];if(!itens.length||itens.length>100)throw new Error('Selecione entre 1 e 100 atendimentos');const normalizados=itens.map((item,indice)=>{const id=text(item?.id,80),st=String(item?.status||''),charged=Number(item?.sessoes_cobradas||0),received=Number(item?.valor_recebido||0),comentario=String(item?.comentario||'').trim();if(!['realizado','falta','cancelado'].includes(st))throw new Error(`Linha ${indice+1}: escolha o comparecimento`);if(![charged,received].every(Number.isFinite)||charged<0||received<0)throw new Error(`Linha ${indice+1}: valores de cobrança inválidos`);if(st!=='realizado'&&(charged!==0||received!==0))throw new Error(`Linha ${indice+1}: falta ou cancelamento não podem cobrar sessões`);if(comentario.length>500)throw new Error(`Linha ${indice+1}: comentário muito extenso`);return{id,status:st,sessoes_cobradas:charged,valor_recebido:received,comentario};});const row=await rest('rpc/finalizar_agenda_em_lote',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({p_itens:normalizados})},'Não foi possível salvar o lote');return res.status(200).json(row);}
 if(b.action==='update_appointment'){const id=text(b.id,80),payload={atualizado_em:new Date().toISOString()};if(['agendado','realizado','falta','cancelado'].includes(b.status))payload.status=b.status;const rows=await rest(`agenda_atendimentos?id=eq.${encodeURIComponent(id)}`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify(payload)},'Falha ao atualizar atendimento');return res.status(200).json(rows[0]);}
 if(b.action==='reschedule_appointment'){const id=text(b.id,80),data_atendimento=text(b.data_atendimento,10),horario=normalizeTime(text(b.horario,5));if(!/^\d{4}-\d{2}-\d{2}$/.test(data_atendimento))throw new Error('Data inválida');const rows=await rest(`agenda_atendimentos?id=eq.${encodeURIComponent(id)}&status=eq.agendado&sessao_id=is.null`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({data_atendimento,horario,atualizado_em:new Date().toISOString()})},'Falha ao remarcar atendimento');if(!rows.length)throw new Error('Só é possível remarcar atendimentos agendados e ainda não confirmados.');return res.status(200).json(rows[0]);}
 if(b.action==='delete_appointment'){const id=text(b.id,80);await rest(`agenda_atendimentos?id=eq.${encodeURIComponent(id)}&status=eq.agendado&sessao_id=is.null`,{method:'DELETE',headers:{Prefer:'return=minimal'}},'Falha ao excluir atendimento');return res.status(200).json({deleted:true});}
 if(b.action==='delete_patient'){const id=text(b.id,80),nome=text(b.nome_confirmacao,120),patient=await rest(`pacientes?select=nome&id=eq.${encodeURIComponent(id)}`);if(!patient.length)throw new Error('Paciente não encontrado');if(patient[0].nome.trim().toLowerCase()!==nome.trim().toLowerCase())throw new Error('Nome de confirmação não confere');await rest('rpc/excluir_paciente_definitivo',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify({p_paciente_id:id})},'Falha ao excluir paciente');return res.status(200).json({deleted:true});}
 throw new Error('Ação inválida');
}
async function sessions(req,res){
 if(req.method==='GET'){
  // Mês em branco = todo o histórico (pedido: "ver tudo o que foi feito e
  // tudo o que foi acertado"). Sem filtro de data, a tabela sessoes já
  // passa de 1000 linhas -- pagina em blocos de 1000 igual allSessions(),
  // senão o PostgREST corta silenciosamente no limite padrão.
  let path=`sessoes?select=id,paciente_id,source_key,data_sessao,horario,modalidade,comparecimento,sessoes_cobradas,valor_sessao,valor_final,comentario,pacientes(nome,ativo,modalidade),convenios(nome)&order=data_sessao.asc,horario.asc,id.asc`;
  if(req.query.month){const{first,last}=monthBounds(normalizeMonth(req.query.month));path+=`&data_sessao=gte.${first}&data_sessao=lte.${last}`;}
  if(req.query.paciente_id)path+=`&paciente_id=eq.${encodeURIComponent(req.query.paciente_id)}`;
  // Valor combinado atual de cada paciente (recorrência ativa): sugestão para
  // sessões antigas que ficaram sem valor unitário.
  const comSugestao=async list=>{
    const comModalidade=list.map(x=>({...x,modalidade:x.pacientes?.modalidade||x.modalidade||''}));
    if(!comModalidade.some(x=>!(Number(x.valor_sessao)>0)))return comModalidade;
    const regras=await rest('recorrencias_atendimento?select=paciente_id,valor_sessao&ativo=eq.true&order=vigencia_inicio.desc',{},'Falha ao carregar valores');
    const porPaciente={};regras.forEach(r=>{if(!(r.paciente_id in porPaciente)&&Number(r.valor_sessao)>0)porPaciente[r.paciente_id]=Number(r.valor_sessao);});
    return comModalidade.map(x=>Number(x.valor_sessao)>0?x:{...x,valor_sugerido:porPaciente[x.paciente_id]||0});
  };
  const extrasWellz=async()=>{const w=await wellzDados();if(!w.pacienteId||(req.query.paciente_id&&req.query.paciente_id!==w.pacienteId))return[];return linhasDetalhadas(w.semanas,w.historico,w.pacienteId,{month:req.query.month?normalizeMonth(req.query.month):''});};
  const chave='sessions:'+(req.query.month||'')+':'+(req.query.paciente_id||'');
  return res.status(200).json(await cached(chave,async()=>{
    let histPath='sessoes?select=id,paciente_id,source_key,data_sessao,horario,comparecimento,sessoes_cobradas&order=data_sessao.asc,horario.asc,id.asc';
    if(req.query.paciente_id)histPath+=`&paciente_id=eq.${encodeURIComponent(req.query.paciente_id)}`;
    const [rows,extras,historyRows]=await Promise.all([
      restAll(path,1000,'Falha ao carregar atendimentos'),
      extrasWellz(),
      req.query.month?restAll(histPath,1000,'Falha ao carregar histórico de pagamentos'):Promise.resolve(null)
    ]);
    const sugeridas=await comSugestao(rows);
    return marcarSessoesPagas([...sugeridas,...extras],historyRows||sugeridas);
  }));
 }
 if(req.method!=='POST')return res.status(405).json({error:'Method not allowed'});const b=req.body||{};
 if(b.action==='update_session'){
  const id=text(b.id,80),comparecimento=['Sim','Não','Cancelado'].includes(b.comparecimento)?b.comparecimento:null;
  if(!comparecimento)throw new Error('Comparecimento inválido');
  const cobradas=Number(b.sessoes_cobradas||0),final=Number(b.valor_final||0);
  if(![cobradas,final].every(Number.isFinite)||cobradas<0||final<0)throw new Error('Valores inválidos');
  const comentario=String(b.comentario||'').trim().slice(0,500)||null;
  const consumida=comparecimento==='Sim'?1:0;
  // Sessão sem valor unitário (valor_sessao 0) fazia o dashboard ignorar o valor
  // recebido (ele soma cobradas × valor_sessao). Completa o valor unitário a
  // partir do informado na tela ou do valor recebido ÷ sessões pagas.
  const atual=(await rest(`sessoes?id=eq.${encodeURIComponent(id)}&select=valor_sessao&limit=1`,{},'Falha ao carregar atendimento'))[0]||{};
  const patch={comparecimento,sessoes_cobradas:cobradas,sessao_consumida:consumida,valor_final:final,comentario,atualizado_em:new Date().toISOString()};
  if(!(Number(atual.valor_sessao)>0)){
    const unit=Number(b.valor_sessao)>0?Number(b.valor_sessao):(cobradas>0&&final>0?Math.round(final/cobradas*100)/100:0);
    if(unit>0){patch.valor_sessao=unit;patch.valor_total=Math.round(cobradas*unit*100)/100;}
  }
  const rows=await rest(`sessoes?id=eq.${encodeURIComponent(id)}`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify(patch)},'Falha ao atualizar atendimento');
  // Se essa sessão estiver vinculada a um atendimento da Agenda, sincroniza o
  // status/valores de volta -- sem isso, editar por aqui deixava a Agenda
  // (e o status "Cancelado"/"Não"/"Sim" mostrado lá) permanentemente
  // desatualizada em relação ao que foi corrigido no Dashboard.
  const statusAgenda={Sim:'realizado',Não:'falta',Cancelado:'cancelado'}[comparecimento];
  await rest(`agenda_atendimentos?sessao_id=eq.${encodeURIComponent(id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({status:statusAgenda,sessoes_cobradas:cobradas,sessao_consumida:consumida,valor_recebido:final,atualizado_em:new Date().toISOString()})});
  return res.status(200).json(rows[0]);
 }
 throw new Error('Ação inválida');
}
export default async function handler(req,res){if(!await requireAuth(req,res))return;req.query=req.query||{};try{if(req.query.resource==='agenda')return await agenda(req,res);if(req.query.resource==='sessions')return await sessions(req,res);if(req.method!=='GET')return res.status(405).json({error:'Method not allowed'});return res.status(200).json(await cached('operational',async()=>{const[rows,wellz]=await Promise.all([allSessions(),wellzDados()]);return[...rows.map(r=>({'Data':brDate(r.data_sessao),'Paciente':r.pacientes.nome,'Gênero':r.pacientes?.genero||r.genero||'','Faixa Etária':normalizarFaixa(r.pacientes?.faixa_etaria||r.faixa_etaria)||'','Modalidade':r.pacientes?.modalidade||r.modalidade||'','Convênio':r.convenios?.nome||'','Horário':r.horario||'','Valor da sessão':Number(r.valor_sessao)>0?r.valor_sessao:(Number(r.sessoes_cobradas)>0&&Number(r.valor_final)>0?Math.round(r.valor_final/r.sessoes_cobradas*100)/100:r.valor_sessao),'Sessões cobradas':r.sessoes_cobradas,'Valor total':r.valor_total,'Valor final':r.valor_final,'Ativo':r.pacientes.ativo?'Ativo':'','Comparecimento':r.comparecimento||'','Motivo':r.motivo||'','CNPJ?':r.cnpj?'Sim':'Não','Comentário':r.comentario||''})),...linhasDashboard(wellz.semanas,wellz.historico)];}));}catch(e){return res.status(/inválid|obrigatór/i.test(e.message)?400:500).json({error:e.message||'Não foi possível concluir'});}}
