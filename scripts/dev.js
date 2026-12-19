process.env.NODE_ENV = process.env.NODE_ENV || 'development';

const app = require('../server');
app.startServer();
