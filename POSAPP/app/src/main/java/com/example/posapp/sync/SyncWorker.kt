package com.example.posapp.sync


import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.example.posapp.core.ServiceLocator
import retrofit2.HttpException

class SyncWorker(appContext: Context, params: WorkerParameters) : CoroutineWorker(appContext, params) {
    override suspend fun doWork(): Result {
        val repo = ServiceLocator.provideRepository(applicationContext)
        return try {
            repo.initialPull()
            repo.processOutbox()
            Result.success()
        } catch (e: HttpException) {
            if (e.code() == 401) Result.failure() else Result.retry()
        } catch (e: Exception) {
            e.printStackTrace()
            Result.retry()
        }
    }


    companion object {
        fun enqueue(context: Context) {
            val req = OneTimeWorkRequestBuilder<SyncWorker>().build()
            WorkManager.getInstance(context).enqueue(req)
        }
    }
}