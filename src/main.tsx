import ReactDOM from 'react-dom/client';
import App from './App';
import './styles/app.css';
import { PRODUCT } from './config/product';

if (PRODUCT.SKIN) document.documentElement.dataset.skin = PRODUCT.SKIN;

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(<App />);
