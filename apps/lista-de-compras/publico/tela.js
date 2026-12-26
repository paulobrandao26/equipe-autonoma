// Função para formatar data atual
function dataAtual(){return new Date().toISOString().slice(0,10)}

// Elementos
const formAdd=document.getElementById('form-add');
const inputDesc=document.getElementById('input-descricao');
const lista=document.getElementById('lista-itens');
const msgErro=document.getElementById('msg-erro');
const msgVazia=document.getElementById('msg-vazia');

async function fetchAPI(pedido){
  const resp=await fetch(pedido.caminho,{method:pedido.metodo,headers:{"Content-Type":"application/json"},body:pedido.corpo?JSON.stringify(pedido.corpo):null});
  const corpo=await resp.json().catch(()=>null);
  return {status:resp.status,corpo};
}

async function carregar(){
  const res=await fetchAPI({metodo:'GET',caminho:'/api/itens',busca:{},corpo:null});
  if(res.status!==200){msgErro.textContent='Erro ao carregar itens';return}
  lista.replaceChildren();
  if(res.corpo.length===0){msgVazia.hidden=false;return}else{msgVazia.hidden=true}
  res.corpo.forEach(item=>{
    const li=document.createElement('li');
    const chk=document.createElement('input');chk.type='checkbox';chk.id='chk-'+item.id;chk.checked=!!item.concluido;
    const lbl=document.createElement('label');lbl.htmlFor=chk.id;lbl.textContent=item.descricao;
    const btn=document.createElement('button');btn.textContent='Excluir';btn.dataset.id=item.id;
    li.appendChild(chk);li.appendChild(lbl);li.appendChild(btn);
    lista.appendChild(li);
    chk.addEventListener('change',()=>marcar(item.id,chk.checked));
    btn.addEventListener('click',()=>apagar(item.id));
  });
}

async function marcar(id,concluido){
  const res=await fetchAPI({metodo:'PUT',caminho:`/api/itens/${id}`,busca:{},corpo:{concluido:concluido?1:0}});
  if(res.status!==200){msgErro.textContent=res.corpo?.erro||'Erro ao marcar';return}
  carregar();
}

async function apagar(id){
  const res=await fetchAPI({metodo:'DELETE',caminho:`/api/itens/${id}`,busca:{},corpo:null});
  if(res.status!==204){msgErro.textContent=res.corpo?.erro||'Erro ao excluir';return}
  carregar();
}

formAdd.addEventListener('submit',async e=>{e.preventDefault();msgErro.textContent='';const desc=inputDesc.value.trim();if(!desc){msgErro.textContent='Descrição vazia';return}
  const res=await fetchAPI({metodo:'POST',caminho:'/api/itens',busca:{},corpo:{descricao:desc,concluido:0,criado_em:dataAtual()}});
  if(res.status!==201){msgErro.textContent=res.corpo?.erro||'Erro ao adicionar';return}
  inputDesc.value='';carregar();});

carregar();