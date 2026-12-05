import { startService } from '../../shared/service.js';
import router from './routes.js';

await startService('ai', router, 3005);
