import "maplibre-gl/dist/maplibre-gl.css";
import "./main.css";
import { createApp } from "vue";
import App from "./App.vue";
import AdminPage from "./AdminPage.vue";

createApp(location.pathname === "/admin" ? AdminPage : App).mount("#app");
