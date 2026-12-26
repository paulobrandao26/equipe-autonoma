"""Desenha a galeria de bonequinhos. Cada um sai em duas versões: `x.svg`, para os agentes, e `rei-x.svg`, com coroa, para o dono.

python ferramentas/rostos.py
"""

from pathlib import Path

PASTA = Path(__file__).parent.parent / "nuvem/public/fotos/galeria"
TINTA = "#14213d"
BRILHO = (
    '<defs><linearGradient id="brilho" x1="0" y1="0" x2=".7" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".85"/><stop offset=".4" stop-color="#fff" stop-opacity="0"/>'
    '<stop offset=".65" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".32"/></linearGradient></defs>'
    '<rect x="2.500" y="2.500" width="91" height="91" rx="23.500" fill="none" stroke="url(#brilho)" stroke-width="5"/></svg>'
)
COROA = (
    '<path fill="#ffc933" stroke="#8a5200" stroke-width="2" stroke-linejoin="round" d="M28 32 24 11l12.500 8.500L48 5l11.500 14.500L72 11l-4 21q-20-5-40 0z"/>'
    '<path d="M28.500 27.500q19.500-5 39 0" fill="none" stroke="#e89a10" stroke-width="2.500"/><g fill="#fff3c4" stroke="#8a5200" stroke-width="1.500">'
    '<circle cx="24" cy="11" r="3"/><circle cx="48" cy="6" r="3.200"/><circle cx="72" cy="11" r="3"/></g><circle cx="48" cy="20.500" r="2.800" fill="#0282c4"/>'
)

# cabelo: (atrás da cabeça, na frente). C é a cor.
CABELOS = {
    "careca": ("", ""),
    "curto": ("", '<path fill="C" d="M29 45c-2-16 5-26 19-26s21 10 19 26c-2-3-3-7-4-11-9 3-21 3-30 0-1 4-2 8-4 11z"/>'),
    "raspado": ("", '<path fill="C" d="M29.500 43c-1-14 6-22 18.500-22s19.500 8 18.500 22c-1.500-3-2-6-2.500-9-5-4-10-5-16-5s-11 1-16 5c-.5 3-1 6-2.500 9z"/>'),
    "crespo": ("", '<path fill="C" d="M29 46c-6-3-6-10-2-13-2-6 3-11 8-11 3-5 9-5 13-3 4-2 10-2 13 3 5 0 10 5 8 11 4 3 4 10-2 13 0-6-2-11-5-13.500-9 3-19 3-28 0-3 2.500-5 7.500-5 13.500z"/>'),
    "ondulado": ("", '<path fill="C" d="M28 47c-4-9-2-22 6-26 9-5 21-5 28 0 8 4 10 17 6 26-2-3-3-8-5-12-4 1-8 0-11-3-5 4-12 5-18 4-3 3-4 7-6 11z"/>'),
    "topete": ("", '<path fill="C" d="M29 43c-3-12 1-21 9-24 2-5 12-8 21-5 8 2 11 9 9 15 1 5 0 10-1 14-2-3-3-7-3-11-10 2-19 1-26-3-4 3-7 8-9 14z"/>'),
    "entradas": ("", '<path fill="C" d="M29 49c-3-9-1-17 4-21 1 5 0 8-1 12 0 4-1 7-3 9zM67 49c3-9 1-17-4-21-1 5 0 8 1 12 0 4 1 7 3 9z"/>'),
    "longo": ('<path fill="C" d="M25 44c0-19 9-30 23-30s23 11 23 30v26c0 6-4 8-8 8H33c-4 0-8-2-8-8z"/>', '<path fill="C" d="M29 45c-1-16 6-25 20-25 12 0 19 9 18 25-3-3-5-7-6-12-9 3-19 3-24-1-2 5-4 9-8 13z"/>'),
    "franja": ('<path fill="C" d="M25 44c0-19 9-30 23-30s23 11 23 30v14c0 5-3 7-7 7H32c-4 0-7-2-7-7z"/>', '<path fill="C" d="M29 46c-2-17 6-27 19-27s21 10 19 27c-1-2-2-5-2-8-11-2-23-2-34 0 0 3-1 6-2 8z"/>'),
    "black": (
        '<g fill="C"><circle cx="30" cy="34" r="13"/><circle cx="66" cy="34" r="13"/><circle cx="48" cy="22" r="14"/><circle cx="25" cy="50" r="12"/><circle cx="71" cy="50" r="12"/><circle cx="37" cy="23" r="12"/><circle cx="59" cy="23" r="12"/></g>',
        '<path fill="C" d="M30 38c2-10 9-15 18-15s16 5 18 15c-5-6-11-8-18-8s-13 2-18 8z"/>',
    ),
    "trancas": (
        '<path fill="C" d="M26 42c0-18 9-27 22-27s22 9 22 27z"/><g fill="none" stroke="C" stroke-width="6" stroke-linecap="round" stroke-dasharray="1 6"><path d="M27 40v40M33 44v38M63 44v38M69 40v40"/></g><g fill="none" stroke="C" stroke-width="4" stroke-linecap="round"><path d="M27 40v40M33 44v38M63 44v38M69 40v40"/></g>',
        '<path fill="C" d="M29 43c0-14 7-23 19-23s19 9 19 23c-3-3-5-6-6-10-5-1-10-3-13-7-3 4-8 6-13 7-1 4-3 7-6 10z"/>',
    ),
    "cacheado": (
        '<g fill="C"><circle cx="48" cy="22" r="11"/><circle cx="35" cy="25" r="10"/><circle cx="61" cy="25" r="10"/><circle cx="28" cy="37" r="9"/><circle cx="68" cy="37" r="9"/><circle cx="27" cy="50" r="9"/><circle cx="69" cy="50" r="9"/><circle cx="29" cy="63" r="9"/><circle cx="67" cy="63" r="9"/></g>',
        '<path fill="C" d="M30 42c0-13 6-21 18-21s18 8 18 21c-3-2-5-5-6-9-4 2-8 1-11-2-5 5-9 5-13 3-1 4-3 6-6 8z"/>',
    ),
    "rabo": (
        '<path fill="C" d="M62 24c14-4 20 8 17 22-1 8-4 13-9 17 1-9 0-17-4-23z"/><path fill="C" d="M27 44c0-17 8-28 21-28s21 11 21 28z"/>',
        '<path fill="C" d="M29 44c-1-15 6-24 19-24s20 9 19 24c-3-3-5-7-6-11-10 1-19-1-25-5-1 7-3 12-7 16z"/>',
    ),
    "coque": ('<circle cx="48" cy="13" r="9" fill="C"/><path fill="C" d="M28 44c0-17 7-26 20-26s20 9 20 26z"/>', '<path fill="C" d="M29 43c0-14 7-22 19-22s19 8 19 22c-2-3-4-6-5-10-9-3-19-3-28 0-1 4-3 7-5 10z"/>'),
    "chanel": ('<path fill="C" d="M24 46c0-20 9-31 24-31s25 11 25 31c0 9-3 15-7 17H31c-4-2-7-8-7-17z"/>', '<path fill="C" d="M29 41c1-14 9-21 21-21 10 0 17 7 17 21-7-2-13-6-16-12-4 7-12 11-22 12z"/>'),
    "lenco": (
        '<path fill="C" d="M22 50c0-24 10-36 26-36s26 12 26 36c0 14 4 22 8 28H14c4-6 8-14 8-28z"/>',
        '<path fill="C" fill-rule="evenodd" d="M48 16c15 0 22 10 22 28 0 17-9 28-22 28S26 61 26 44c0-18 7-28 22-28zm0 11c-9 0-14 6-14 17s6 19 14 19 14-8 14-19-5-17-14-17z"/><path fill="C" d="M27 62c12 12 30 12 42 0l5 16c-16 10-36 10-52 0z"/><path fill="#000" opacity=".1" d="M27 62c12 12 30 12 42 0l5 16c-16 10-36 10-52 0z"/>',
    ),
}
BARBAS = {
    "": "",
    "cheia": '<path fill="C" d="M30 44c1 5 3 7 7 7 4-1 7-2.500 11-2.500S55 50 59 51c4 0 6-2 7-7 1 14-6 23-18 23S29 58 30 44z"/>',
    "bigode": '<path fill="C" d="M37.500 53.500c2.500-4 7.500-4.500 10.500-2 3-2.500 8-2 10.500 2-3.500 1.500-7.500 1.500-10.500-.5-3 2-7 2-10.500.5z"/>',
    "cavanhaque": '<path fill="C" d="M42.500 60q5.500-3 11 0-1 6-5.500 6.500-4.500-.5-5.500-6.500z"/><path fill="C" d="M37.500 53.500c2.500-4 7.500-4.500 10.500-2 3-2.500 8-2 10.500 2-3.500 1.500-7.500 1.500-10.500-.5-3 2-7 2-10.500.5z"/>',
}
# roupa: por cima do corpo, que já tem a cor dela
ROUPAS = {
    "camiseta": '<path fill="none" stroke="#fff" stroke-width="3" d="M38 73q10 9 20 0"/>',
    "lisa": '<path fill="#000" opacity=".18" d="M36 73q12 14 24 0l3 1q-15 20-30 0z"/>',
    "paleto": '<path fill="#fff" d="M38 72l10 13 10-13 5 2-15 22-15-22z"/><path fill="#ffc933" d="M46 81h4l2 10-4 5-4-5z"/>',
    "camisa": '<path fill="#fff" d="M38 72l10 12 10-12 5 2-15 22-15-22z"/>',
    "moletom": '<path fill="#000" opacity=".2" d="M32 73c4 14 28 14 32 0l5 3c-5 18-37 18-42 0z"/><path d="M42 84v9M54 84v9" stroke="#fff" stroke-width="2.200" stroke-linecap="round"/>',
    "jaleco": '<path fill="#6fb7c9" d="M39 73l9 23 9-23q-9 8-18 0z"/><path d="M38 72l8 24M58 72l-8 24" stroke="#c9ced6" stroke-width="2"/>',
    "macacao": '<path fill="#33557f" d="M30 96V79l6-5 3 9h18l3-9 6 5v17z"/><g fill="#ffc933"><circle cx="38" cy="85" r="1.800"/><circle cx="58" cy="85" r="1.800"/></g>',
    "listras": '<path d="M17 82q31-13 62 0M12 91q36-13 72 0" stroke="#fff" stroke-width="3.500" fill="none"/>',
}
BOCAS = {
    "sorriso": '<path d="M42 54q6 5 12 0" fill="none" stroke="#14213d" stroke-width="2.200" stroke-linecap="round"/>',
    "aberto": '<path d="M41 53q7 8 14 0z" fill="#fff" stroke="#14213d" stroke-width="1.600" stroke-linejoin="round"/>',
    "leve": '<path d="M44 55.500q4 2 8 0" fill="none" stroke="#14213d" stroke-width="2.100" stroke-linecap="round"/>',
    "clara": '<path d="M42.500 56q5.500 4 11 0" stroke="#f3d9c7" stroke-width="2.200" fill="none" stroke-linecap="round"/>',
    "batom": '<path d="M42.500 54q5.500 5 11 0-5.500-1-11 0z" fill="#b3263a" stroke="#b3263a" stroke-width="1.600" stroke-linejoin="round"/>',
}
EXTRAS = {
    "oculos": '<g fill="none" stroke="#14213d" stroke-width="2.200"><circle cx="40.500" cy="45" r="6.500"/><circle cx="55.500" cy="45" r="6.500"/><path d="M47 45h2"/></g>',
    "quadrado": '<g fill="none" stroke="#ffc24a" stroke-width="2.400"><rect x="33.500" y="40" width="13" height="10" rx="3"/><rect x="49.500" y="40" width="13" height="10" rx="3"/><path d="M46.500 44h3"/></g>',
    "brincos": '<g fill="#ffc933" stroke="#8a5200" stroke-width=".8"><circle cx="30" cy="56" r="2.800"/><circle cx="66" cy="56" r="2.800"/></g>',
    "sardas": '<g fill="#c9835a"><circle cx="37" cy="50" r="1"/><circle cx="40" cy="51.500" r="1"/><circle cx="56" cy="51.500" r="1"/><circle cx="59" cy="50" r="1"/></g>',
    "rugas": '<path d="M36 50q1.500 2 4 2M60 50q-1.500 2-4 2M43 32q5-1.500 10 0" fill="none" stroke="#000" opacity=".28" stroke-width="1.300" stroke-linecap="round"/>',
}
ESCURA, MEDIA, MORENA, OLIVA, CLARA = "#7a4e35", "#94623f", "#c08258", "#dba981", "#f1c6a6"
PRETO, CASTANHO, RUIVO, LOIRO, GRISALHO, BRANCO = "#1f1612", "#6b3d22", "#b9501f", "#e0a93b", "#8d939e", "#e9ebef"

# nome do arquivo: fundo, pele, (cabelo, cor), barba, boca, (roupa, cor), extras
GENTE = {
    "01": ("#3f7f8c", MORENA, ("curto", PRETO), "cheia", "clara", ("paleto", "#1f2f4a"), ()),
    "02": ("#e8b23a", ESCURA, ("crespo", PRETO), "", "aberto", ("lisa", "#f4efe1"), ()),
    "03": ("#a9c4f5", CLARA, ("ondulado", CASTANHO), "cavanhaque", "leve", ("camisa", "#1e5b4a"), ()),
    "04": ("#f0a27c", ESCURA, ("raspado", PRETO), "", "sorriso", ("moletom", "#2f6fde"), ("oculos",)),
    "05": ("#8fc7b5", CLARA, ("topete", LOIRO), "", "aberto", ("listras", "#2f6fde"), ()),
    "06": ("#c9b6e8", OLIVA, ("curto", PRETO), "", "leve", ("jaleco", "#fff"), ("oculos",)),
    "07": ("#b9d468", MEDIA, ("careca", PRETO), "cheia", "clara", ("macacao", "#f4efe1"), ()),
    "08": ("#5fc3cf", CLARA, ("entradas", GRISALHO), "bigode", "leve", ("camisa", "#7a3b2e"), ("rugas",)),
    "09": ("#f3a7b8", CLARA, ("curto", RUIVO), "cheia", "clara", ("moletom", "#1e8a5b"), ()),
    "10": ("#d9dce3", ESCURA, ("entradas", BRANCO), "", "sorriso", ("paleto", "#5a2f4a"), ("rugas", "oculos")),
    "11": ("#5fc3cf", ESCURA, ("trancas", PRETO), "", "aberto", ("camiseta", "#d95b2b"), ("brincos",)),
    "12": ("#f3a7b8", CLARA, ("longo", LOIRO), "", "batom", ("lisa", "#2f6fde"), ()),
    "13": ("#e8b23a", MORENA, ("cacheado", "#3a2016"), "", "aberto", ("lisa", "#1e8a5b"), ("brincos",)),
    "14": ("#8fc7b5", OLIVA, ("franja", PRETO), "", "sorriso", ("jaleco", "#fff"), ()),
    "15": ("#a9c4f5", ESCURA, ("black", PRETO), "", "batom", ("paleto", "#5a2f4a"), ("quadrado",)),
    "16": ("#b9d468", CLARA, ("rabo", RUIVO), "", "sorriso", ("macacao", "#f4efe1"), ("sardas",)),
    "17": ("#c9b6e8", MORENA, ("lenco", "#1e8a5b"), "", "sorriso", ("lisa", "#1b4a3c"), ()),
    "18": ("#f0a27c", CLARA, ("chanel", BRANCO), "", "sorriso", ("camisa", "#3a4fb0"), ("rugas", "oculos")),
    "19": ("#3f7f8c", MEDIA, ("coque", PRETO), "", "batom", ("listras", "#e8a020"), ("brincos",)),
    "20": ("#d9dce3", OLIVA, ("longo", CASTANHO), "", "aberto", ("moletom", "#3a4fb0"), ("quadrado",)),
}


def desenhar(fundo, pele, cabelo, barba, boca, roupa, extras, coroa=False) -> str:
    atras, frente = (p.replace('"C"', f'"{cabelo[1]}"') for p in CABELOS[cabelo[0]])
    pelos = BARBAS[barba].replace('"C"', f'"{cabelo[1]}"')
    sobrancelha = TINTA if cabelo[1] in (PRETO, BRANCO) else "#4f2b17"
    corpo = (
        f'{atras}<path fill="{roupa[1]}" d="M10 96c0-17 15-25 38-25s38 8 38 25z"/><path fill="{pele}" d="M39 58h18v13c0 5-4 9-9 9s-9-4-9-9z"/>'
        f'<path fill="#000" opacity=".12" d="M39 62c6 5 12 5 18 0v5c-6 5-12 5-18 0z"/>{ROUPAS[roupa[0]]}<ellipse cx="48" cy="44" rx="18" ry="21" fill="{pele}"/>{pelos}'
        f'<g fill="{TINTA}"><circle cx="41" cy="45" r="2.200"/><circle cx="55" cy="45" r="2.200"/></g>'
        f'<path d="M37 38.500q4-3 8-1M51 37.500q4-2 8 1" fill="none" stroke="{sobrancelha}" stroke-width="2" stroke-linecap="round"/>{BOCAS[boca]}{frente}{"".join(EXTRAS[x] for x in extras)}'
    )
    if coroa:  # a cabeça desce para a coroa caber; o vermelho é a cor do dono
        corpo = f'<g transform="translate(0 9)">{corpo}</g>{COROA}'
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><path fill="{"#b3263a" if coroa else fundo}" d="M0 0h96v96H0z"/>{corpo}{BRILHO}\n'


if __name__ == "__main__":
    PASTA.mkdir(exist_ok=True)
    for quem, partes in GENTE.items():
        (PASTA / f"{quem}.svg").write_text(desenhar(*partes), encoding="utf-8")
        (PASTA / f"rei-{quem}.svg").write_text(desenhar(*partes, coroa=True), encoding="utf-8")
