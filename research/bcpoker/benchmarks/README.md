# Benchmark de lectura de índices

```
pip install -r requirements.txt
python card_index_benchmark.py --cache /tmp/bcpoker
```

Descarga las 5 capturas, comprueba su sha256 y lee cada carta con plantillas de **otras** capturas.

| Recorte | Plantillas | Rango | Palo (dentro de su color) |
| --- | --- | --- | --- |
| Componentes | Misma tipografía | 8/8 | 15/17 |
| Componentes | Otra tipografía | 15/21 | 20/27 |
| Cajas fijas | Misma tipografía | 6/8 | 5/17 |
| Cajas fijas | Otra tipografía | 12/21 | 15/27 |

El color rojo/negro acierta 27 de 29 con un umbral fijo; falla en capturas suaves del cliente Mac.

Al reducir la misma carta (cota superior, con compresión JPEG), el rango acierta 29/29 a 40 px de alto, 28/29 a 32 px y 26/29 a 24 px. El palo es más frágil: 22/29 a 40 px y 18/29 a 24 px.

El tiempo de `results.json` es de Python en un servidor. No predice el del móvil.
