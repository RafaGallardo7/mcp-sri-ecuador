# Cómo contribuir

¡Gracias por tu interés! Este proyecto busca que facturar electrónicamente en Ecuador sea fácil para
desarrolladores y agentes de IA.

## Flujo

1. Abre un issue describiendo el bug o la mejora (si es un error del SRI, incluye el `identificador`
   y el `mensaje` que devolvió, **sin datos personales ni certificados**).
2. Haz un fork y crea una rama: `git checkout -b feat/nota-de-credito`.
3. `npm install`, programa y agrega tests. `npm test` y `npm run typecheck` deben pasar.
4. Abre un pull request con una descripción corta de qué cambia y por qué.

## Reglas

- Todo cálculo tributario nuevo va con tests, idealmente con un ejemplo real o de la ficha técnica.
- Nunca subas certificados `.p12`, claves ni XML con datos reales de contribuyentes.
- Los nombres del dominio van en español (como en la ficha técnica del SRI); el resto del código puede ir en inglés o español, pero de forma consistente con el archivo.
