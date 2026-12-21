root /usr/share/nginx/html;
auth_basic "Signed Check-In judges";
auth_basic_user_file /etc/nginx/demo-auth/judges.htpasswd;
client_max_body_size 31m;
client_body_timeout 240s;
add_header Cache-Control "private, no-store" always;
add_header Permissions-Policy "camera=(self), microphone=(self)" always;
add_header X-Content-Type-Options nosniff always;
add_header X-Frame-Options DENY always;

location /api/ {
    limit_req zone=demo_generation burst=5 nodelay;
    limit_req zone=demo_avatar burst=20 nodelay;
    limit_req_status 429;
    error_page 429 = @demo_rate_limit;
    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header X-Forwarded-For "";
    proxy_set_header X-Demo-Judge $remote_user;
    proxy_set_header Authorization "";
    proxy_connect_timeout 10s;
    proxy_send_timeout 240s;
    proxy_read_timeout 240s;
    proxy_buffering off;
    resolver 127.0.0.11 valid=10s ipv6=off;
    set $api_upstream backend:8000;
    proxy_pass http://$api_upstream;
}

location @demo_rate_limit {
    default_type application/json;
    return 429 '{"error":"Too many demo requests. Please wait a moment and try again."}';
}

location /assets/ {
    try_files $uri =404;
}

location / {
    try_files $uri $uri/ /index.html;
}
