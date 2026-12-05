// Runs the AI service on its own port (microservice mode). In MODE=all the gateway loads routes.js directly.
import { startService } from '../../shared/service.js';
import router from './routes.js';

await startService('ai', router, 3005);
