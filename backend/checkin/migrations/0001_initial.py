import uuid
from django.db import migrations,models
class Migration(migrations.Migration):
    initial=True
    dependencies=[]
    operations=[migrations.CreateModel(name='Intake',fields=[('id',models.UUIDField(primary_key=True,default=uuid.uuid4,editable=False,serialize=False)),('code',models.CharField(max_length=80,blank=True)),('text',models.TextField(blank=True)),('confirmed',models.BooleanField(default=False)),('status',models.CharField(max_length=40,default='Awaiting staff')),('reply',models.CharField(max_length=250,default='Your request has reached reception.')),('created',models.DateTimeField(auto_now_add=True))])]
