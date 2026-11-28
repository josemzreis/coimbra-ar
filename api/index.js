// Função serverless da Vercel: recebe todos os pedidos /api/* (ver rewrites em vercel.json)
'use strict';
module.exports = require('../lib/app').handler;
