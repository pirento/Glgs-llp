import { startService } from '../../shared/service.js';
import router from './routes.js';

await startService('reports', router, 3004);
