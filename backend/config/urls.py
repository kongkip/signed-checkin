from django.urls import path

from checkin import views

urlpatterns = [
    path('api/config/', views.config),
    path('api/asl/content/', views.asl_content),
    path('api/asl/content/<str:content_id>/video/', views.asl_content_video),
    path('api/asl/review/', views.asl_review_video),
    path('api/recognize/', views.recognize),
    path('api/video/youtube/', views.youtube_import),
    path('api/queue/', views.queue),
    path('api/queue/<uuid:pk>/', views.detail),
    path('api/queue/<uuid:pk>/messages/', views.ticket_messages),
    path('api/queue/<uuid:pk>/feedback/', views.feedback),
    path('api/queue/<uuid:pk>/avatar/', views.avatar_video),
    path('api/auth/csrf/', views.csrf),
    path('api/auth/login/', views.login_view),
    path('api/auth/logout/', views.logout_view),
    path('api/auth/me/', views.me),
]
